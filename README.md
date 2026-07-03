# Chat assistente com PDF, áudio e Ollama

Este projeto é um assistente local em navegador que permite:
- enviar um PDF e extrair texto com PDF.js;
- enviar um áudio MP3/MP4 e transcrevê-lo localmente com Whisper.cpp;
- conversar com um modelo local do Ollama usando o conteúdo carregado como contexto.

## Funcionalidades

- Upload de PDF para leitura de texto
- Upload de áudio para transcrição local
- Perguntas sobre o conteúdo carregado
- Ações rápidas de resumo, tópicos e perguntas sugeridas
- Persistência da conversa no navegador

## Requisitos

- Python 3.10+
- Ollama instalado e em execução
- Modelo Phi-3 baixado localmente
- Whisper.cpp instalado e acessível no sistema
- Navegador moderno

## Instalação

1. Clone o repositório.
2. Instale o modelo Phi-3 no Ollama:

```bash
ollama pull phi3
```

3. Inicie o Ollama, se ainda não estiver rodando:

```bash
ollama serve
```

4. Inicie o servidor de transcrição:

```bash
python server.py
```

5. Abra o arquivo [index.html](index.html) em um navegador, ou sirva a pasta com um servidor simples:

```bash
python -m http.server 8000
```

Em seguida, acesse http://localhost:8000.

## Variáveis de ambiente

Se necessário, ajuste o caminho do executável do Whisper.cpp:

No Windows PowerShell:

```powershell
$env:WHISPER_CPP_BINARY="C:\caminho\para\whisper-cli.exe"
$env:WHISPER_CPP_MODEL="C:\caminho\para\ggml-base.bin"
```

## Estrutura do projeto

- [app.js](app.js): lógica do frontend e integração com Ollama/Whisper
- [server.py](server.py): servidor local para receber áudio e chamar o Whisper
- [index.html](index.html): interface do chat
- [style.css](style.css): estilos da interface

## Observações

- Para áudio em português, prefira um modelo multilíngue do Whisper.
- O servidor já tenta usar o idioma português ao transcrever.

