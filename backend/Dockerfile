FROM python:3.12-slim

WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    DB_PATH=/data/assistant_log.db \
    GUNICORN_WORKERS=1 \
    TZ=WIB-7

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app.py test_app.py seed.py ./

EXPOSE 5000
# 1 worker per kontainer: kapasitas ditambah lewat replika (horizontal scaling)
CMD ["sh", "-c", "gunicorn -w ${GUNICORN_WORKERS} -b 0.0.0.0:5000 --access-logfile - app:app"]
