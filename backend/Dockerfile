FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /srv

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app

# Railway dan Render memberi nomor port lewat $PORT. Permintaan sampai di sini lewat proxy Railway
# (100.64.0.0/10). Tanpa --forwarded-allow-ips semua pengguna tercatat dengan alamat proxy itu,
# sehingga batas run per menit dihitung bersama.
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --proxy-headers --forwarded-allow-ips=100.64.0.0/10"]
