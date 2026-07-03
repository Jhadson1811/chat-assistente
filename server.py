import json
import os
import re
import shutil
import subprocess
import tempfile
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import urlparse

# Configuracoes de ambiente e valores padrao.
WHISPER_BINARY = os.getenv("WHISPER_CPP_BINARY", "")
WHISPER_MODEL = os.getenv("WHISPER_CPP_MODEL", "ggml-base.en.bin")
HOST = os.getenv("WHISPER_HOST", "127.0.0.1")
PORT = int(os.getenv("WHISPER_PORT", "8765"))

# Locais provaveis dos executaveis Whisper.cpp.
DEFAULT_BINARIES = [
    WHISPER_BINARY,
    "whisper.cpp/build/bin/whisper-cli.exe",
    "whisper.cpp/build/bin/main.exe",
    "whisper.cpp/whisper-cli.exe",
    "whisper.cpp/main.exe",
    "whisper-cli.exe",
    "main.exe"
]


def resolve_whisper_binary():
    """Retorna o caminho do executavel Whisper.cpp encontrado no sistema."""
    for candidate in DEFAULT_BINARIES:
        if not candidate:
            continue
        if os.path.exists(candidate):
            return candidate
        if shutil.which(candidate):
            return candidate
    return None


class WhisperHandler(BaseHTTPRequestHandler):
    """Manipulador HTTP que recebe arquivos de audio e retorna a transcricao."""

    def do_OPTIONS(self):
        """Permite chamadas CORS preflight do navegador."""
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_POST(self):
        """Recebe o POST /transcribe com multipart/form-data e processa o audio."""
        parsed = urlparse(self.path)
        if parsed.path != "/transcribe":
            self.send_response(404)
            self.end_headers()
            return

        content_length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(content_length)

        # Extrai a boundary do cabeçalho Content-Type.
        boundary = self.headers.get("Content-Type", "").split("boundary=")[-1]
        if not boundary:
            self.send_response(400)
            self.end_headers()
            return

        boundary_bytes = boundary.encode()
        parts = body.split(b"--" + boundary_bytes)
        audio_data = None
        filename = None

        # Analisa cada parte do multipart para encontrar o campo 'audio'.
        for part in parts:
            if not part or part in (b"\r\n", b"--\r\n", b"--"):
                continue
            if b"Content-Disposition" in part:
                headers, content = part.split(b"\r\n\r\n", 1)
                if b'name="audio"' in headers:
                    filename_match = re.search(rb'filename="([^"]+)"', headers)
                    if filename_match:
                        filename = filename_match.group(1).decode("utf-8", errors="ignore")
                    audio_data = content[:-2] if content.endswith(b"\r\n") else content

        if not audio_data:
            self.send_response(400)
            self.end_headers()
            self.wfile.write(b"Arquivo de audio nao recebido")
            return

        # Salva o audio recebido em um arquivo temporario.
        with tempfile.NamedTemporaryFile(suffix=os.path.splitext(filename or "audio.mp3")[1] or ".mp3", delete=False) as tmp_audio:
            tmp_audio.write(audio_data)
            audio_path = tmp_audio.name

        # Cria um caminho temporario para o arquivo de transcricao.
        with tempfile.NamedTemporaryFile(suffix=".txt", delete=False) as tmp_txt:
            transcript_path = tmp_txt.name

        try:
            whisper_binary = resolve_whisper_binary()
            if not whisper_binary:
                raise RuntimeError(
                    "Binario do Whisper.cpp nao encontrado. Defina WHISPER_CPP_BINARY ou coloque o executavel no PATH."
                )

            # Constrói o comando para chamar o whisper-cli.exe local.
            output_base = transcript_path[:-4]
            cmd = [
                whisper_binary,
                "-m", WHISPER_MODEL,
                "-f", audio_path,
                "-l", "pt",
                "-otxt",
                "-of", output_base
            ]
            completed = subprocess.run(cmd, check=True, capture_output=True, text=True)
            transcript_output = f"{output_base}.txt"

            # Verifica se o Whisper gerou o arquivo de texto.
            if not os.path.exists(transcript_output):
                raise RuntimeError(completed.stderr.strip() or "Whisper.cpp nao gerou um arquivo de transcricao.")

            with open(transcript_output, "r", encoding="utf-8", errors="ignore") as handle:
                text = handle.read().strip()

            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(json.dumps({"text": text}).encode("utf-8"))
        except Exception as exc:
            self.send_response(500)
            self.send_header("Content-Type", "application/json")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(json.dumps({"error": str(exc)}).encode("utf-8"))
        finally:
            # Remove arquivos temporarios, audio e possivel transcricao.
            for path in [audio_path, transcript_path]:
                if path and os.path.exists(path):
                    os.unlink(path)

    def log_message(self, format, *args):
        # Desativa o log padrao do servidor para manter o console limpo.
        return


if __name__ == "__main__":
    server = HTTPServer((HOST, PORT), WhisperHandler)
    print(f"Whisper.cpp server listening on http://{HOST}:{PORT}/transcribe")
    server.serve_forever()
