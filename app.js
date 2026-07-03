// Importa a biblioteca PDF.js usada para extrair texto de arquivos PDF no navegador.
import * as pdfjsLib from "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.mjs";

// Configurações do aplicativo.
// O Ollama responde perguntas, o Whisper faz a transcrição de áudio.
const OLLAMA_MODEL = "phi3";
const OLLAMA_URL = "http://localhost:11434/api/generate";
const WHISPER_URL = "http://localhost:8765/transcribe";
const MAX_CONTEXT_CHARS = 26000;
const STORAGE_KEY = "chat-assistente-state-v2";

// Elementos do HTML que o app precisa manipular.
const pdfInput = document.querySelector("#pdfInput");
const fileName = document.querySelector("#fileName");
const statusEl = document.querySelector("#status");
const chatHistory = document.querySelector("#chatHistory");
const chatForm = document.querySelector("#chatForm");
const questionInput = document.querySelector("#questionInput");
const sendButton = document.querySelector("#sendButton");
const clearButton = document.querySelector("#clearButton");
const uploadBox = document.querySelector("#uploadBox");
const quickActionButtons = document.querySelectorAll("[data-action]");

// Estado interno do app.
let contextText = ""; // texto extraído do PDF ou transcrito do áudio
let conversation = []; // histórico de mensagens do chat
let currentFileName = ""; // nome do arquivo carregado
let currentContextType = ""; // 'pdf' ou 'audio'

// Inicialização: conecta eventos e restaura o estado salvo.
bindEvents();
restoreState();

// Registra os eventos de clique e arraste que o usuário pode fazer.
function bindEvents() {
  // Quando um arquivo é selecionado pelo input de arquivo.
  pdfInput.addEventListener("change", handlePdfUpload);

  // Quando o usuário envia uma pergunta.
  chatForm.addEventListener("submit", handleQuestion);

  // Botão de limpar conversa.
  clearButton.addEventListener("click", clearConversation);

  // Eventos visuais na área de arrastar e soltar o arquivo.
  ["dragenter", "dragover"].forEach((eventName) => {
    uploadBox.addEventListener(eventName, handleDragOver);
  });

  ["dragleave", "drop"].forEach((eventName) => {
    uploadBox.addEventListener(eventName, handleDragLeave);
  });

  // Quando o usuário solta o arquivo na área.
  uploadBox.addEventListener("drop", handlePdfUpload);

  // Botões de ações rápidas (resumo, tópicos, perguntas).
  quickActionButtons.forEach((button) => {
    button.addEventListener("click", handleQuickAction);
  });
}

// Adiciona estilo visual quando o arquivo é arrastado para a área.
function handleDragOver(event) {
  event.preventDefault();
  uploadBox.classList.add("drag-over");
}

// Remove o estilo visual quando o arquivo sai da área.
function handleDragLeave(event) {
  event.preventDefault();
  uploadBox.classList.remove("drag-over");
}

// Trata o arquivo que o usuário enviou, seja PDF ou áudio.
// Se for PDF, extrai o texto diretamente no navegador.
// Se for áudio, pede ao servidor de transcrição para gerar o texto.
async function handlePdfUpload(event) {
  const file = event.target?.files?.[0] || event.dataTransfer?.files?.[0];
  if (!file) return;

  clearConversation();
  currentFileName = file.name;
  fileName.textContent = file.name;
  disableChat(true);

  const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
  const isAudio = file.name.toLowerCase().endsWith(".mp3") || file.name.toLowerCase().endsWith(".mp4") || file.type.startsWith("audio/") || file.type.startsWith("video/");

  if (!isPdf && !isAudio) {
    addMessage("assistant", "Formato nao suportado. Envie um PDF, MP3 ou MP4.");
    setStatus("Formato nao suportado");
    persistState();
    return;
  }

  try {
    if (isPdf) {
      setStatus("Lendo PDF...");
      const extractedPdf = await extractTextFromPdf(file);
      contextText = extractedPdf.text;
      currentContextType = "pdf";

      if (!contextText.trim()) {
        throw new Error("Nao foi encontrado texto selecionavel neste PDF.");
      }

      addMessage(
        "assistant",
        `PDF carregado: ${file.name}\n\nAgora voce pode perguntar sobre o conteudo ou usar as acoes rapidas.`
      );
      setStatus(`PDF pronto · ${extractedPdf.pages} paginas`);
    } else {
      setStatus("Transcrevendo audio com Whisper.cpp...");
      const transcription = await transcribeAudio(file);
      contextText = transcription;
      currentContextType = "audio";

      if (!contextText.trim()) {
        throw new Error("A transcricao retornou um texto vazio.");
      }

      addMessage(
        "assistant",
        `Audio carregado: ${file.name}\n\nTranscricao concluida. Agora voce pode perguntar sobre o conteudo.`
      );
      setStatus("Audio pronto · transcricao carregada");
    }

    disableChat(false);
    persistState();
  } catch (error) {
    addMessage("assistant", `Erro ao processar o arquivo: ${error.message}`);
    setStatus("Erro ao processar arquivo");
    persistState();
  }
}

// Extrai texto de um arquivo PDF usando PDF.js.
// Converte cada página em texto e junta tudo em uma string.
async function extractTextFromPdf(file) {
  const buffer = await file.arrayBuffer();

  pdfjsLib.GlobalWorkerOptions.workerSrc =
    "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.worker.min.mjs";

  const pdf = await pdfjsLib.getDocument({ data: buffer }).promise;
  const pages = [];

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const text = content.items.map((item) => item.str).join(" ");
    pages.push(`Pagina ${pageNumber}:\n${text}`);
  }

  return {
    text: pages.join("\n\n").slice(0, MAX_CONTEXT_CHARS),
    pages: pdf.numPages
  };
}

// Envia dados de áudio para o servidor Whisper local e recebe a transcrição.
async function transcribeAudio(file) {
  const formData = new FormData();
  formData.append("audio", file, file.name);

  const response = await fetch(WHISPER_URL, {
    method: "POST",
    body: formData
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(errorText || `Servidor de transcricao respondeu com status ${response.status}`);
  }

  const data = await response.json();
  if (data.error) {
    throw new Error(data.error);
  }

  if (!data.text?.trim()) {
    throw new Error("O servidor nao retornou texto transcrito.");
  }

  return data.text.trim().slice(0, MAX_CONTEXT_CHARS);
}

// Trata o envio de uma pergunta pelo usuário.
// Adiciona a pergunta ao chat e envia para o Ollama.
async function handleQuestion(event) {
  event.preventDefault();

  const question = questionInput.value.trim();
  if (!question || !contextText) return;

  addMessage("user", question);
  conversation.push({ role: "Usuario", content: question });
  questionInput.value = "";
  persistState();
  disableChat(true);

  const placeholder = addMessage("assistant", "Pensando...");

  try {
    const answer = await askOllama(question);
    placeholder.querySelector(".bubble").textContent = answer;
    conversation.push({ role: "Assistente", content: answer });
  } catch (error) {
    placeholder.querySelector(".bubble").textContent =
      `Nao consegui falar com o Ollama. Confira se ele esta rodando e se o Phi-3 foi instalado.\n\n${error.message}`;
  } finally {
    disableChat(false);
    persistState();
  }
}

// Ações rápidas que geram prompts prontos para o Ollama.
async function handleQuickAction(event) {
  const action = event.currentTarget.dataset.action;
  if (!contextText) return;

  const actionPrompt = {
    summary: "Resuma o conteudo principal deste documento em poucos paragrafos.",
    topics: "Liste os principais topicos abordados neste documento em bullets.",
    questions: "Sugira 5 perguntas relevantes que um leitor poderia fazer sobre este documento."
  }[action];

  if (!actionPrompt) return;

  disableChat(true);
  const placeholder = addMessage("assistant", "Gerando resposta...");

  try {
    const answer = await askOllama(actionPrompt);
    placeholder.querySelector(".bubble").textContent = answer;
    conversation.push({ role: "Assistente", content: answer });
  } catch (error) {
    placeholder.querySelector(".bubble").textContent =
      `Nao consegui concluir a acao rapida.\n\n${error.message}`;
  } finally {
    disableChat(false);
    persistState();
  }
}

// Monta o prompt que será enviado ao Ollama usando o contexto carregado.
async function askOllama(question) {
  const history = conversation
    .slice(-6)
    .map((item) => `${item.role}: ${item.content}`)
    .join("\n");

  const prompt = `
Voce responde somente com base no conteudo abaixo.
Se a resposta nao estiver no conteudo, diga que nao encontrou essa informacao.
Responda em portugues do Brasil.

TEXTO DO DOCUMENTO:
${contextText}

HISTORICO:
${history || "Sem historico."}

PERGUNTA:
${question}
`.trim();

  const response = await fetch(OLLAMA_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: OLLAMA_MODEL,
      prompt,
      stream: false,
      options: { temperature: 0.2 }
    })
  });

  if (!response.ok) {
    throw new Error(`Ollama respondeu com status ${response.status}`);
  }

  const data = await response.json();
  return data.response?.trim() || "O modelo nao retornou resposta.";
}

function addMessage(role, text) {
  const article = document.createElement("article");
  article.className = `message ${role}`;

  const bubble = document.createElement("div");
  bubble.className = "bubble";
  bubble.textContent = text;

  article.appendChild(bubble);
  chatHistory.appendChild(article);
  chatHistory.scrollTop = chatHistory.scrollHeight;

  return article;
}

function clearConversation() {
  conversation = [];
  contextText = "";
  currentFileName = "";
  currentContextType = "";
  chatHistory.innerHTML = "";
  addMessage("assistant", "Conversa limpa. Envie um PDF ou um audio para comecar.");
  fileName.textContent = "Selecione um arquivo";
  setStatus("Aguardando contexto");
  disableChat(true);
  persistState();
}

function disableChat(disabled) {
  questionInput.disabled = disabled || !contextText;
  sendButton.disabled = disabled || !contextText;
  quickActionButtons.forEach((button) => {
    button.disabled = disabled || !contextText;
  });
}

function setStatus(text) {
  statusEl.textContent = text;
}

function persistState() {
  const state = {
    conversation,
    contextText,
    currentFileName,
    currentContextType
  };

  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function restoreState() {
  const stored = localStorage.getItem(STORAGE_KEY);
  if (!stored) {
    renderWelcomeMessage();
    disableChat(true);
    return;
  }

  try {
    const state = JSON.parse(stored);
    conversation = state.conversation || [];
    contextText = state.contextText || state.pdfText || "";
    currentFileName = state.currentFileName || "";
    currentContextType = state.currentContextType || "";

    if (conversation.length > 0) {
      renderConversation();
    } else {
      renderWelcomeMessage();
    }

    fileName.textContent = currentFileName || "Selecione um arquivo";
    if (contextText) {
      const restoredLabel = currentContextType === "audio" ? "Audio restaurado" : "PDF restaurado";
      setStatus(restoredLabel);
      disableChat(false);
    } else {
      setStatus("Aguardando contexto");
      disableChat(true);
    }
  } catch (error) {
    console.error("Nao foi possivel restaurar o estado salvo", error);
    renderWelcomeMessage();
    disableChat(true);
  }
}

function renderConversation() {
  chatHistory.innerHTML = "";
  conversation.forEach((item) => {
    const role = item.role === "Usuario" ? "user" : "assistant";
    addMessage(role, item.content);
  });
}

function renderWelcomeMessage() {
  chatHistory.innerHTML = "";
  addMessage("assistant", "Envie um PDF ou um audio. Depois faca uma pergunta sobre o conteudo ou use as acoes rapidas.");
}