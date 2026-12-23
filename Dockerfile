FROM python:3.12-slim AS build
COPY --from=ghcr.io/astral-sh/uv:0.9 /uv /bin/uv
WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY screenoutloud screenoutloud
# fetch the text-reading models now, so the container never needs the internet
RUN .venv/bin/python -c "import numpy as np; from screenoutloud.text import Reader; Reader().read(np.zeros((64, 256, 3), np.uint8))"

FROM python:3.12-slim
RUN useradd --uid 10001 --no-create-home app
WORKDIR /app
COPY --from=build /app /app
COPY web web
ENV PATH=/app/.venv/bin:$PATH PYTHONUNBUFFERED=1
USER 10001
EXPOSE 8000
CMD ["uvicorn", "screenoutloud.app:app", "--host", "0.0.0.0", "--port", "8000", "--ws-max-size", "2000000"]
