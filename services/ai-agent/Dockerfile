FROM python:3.13.15-slim-bookworm
WORKDIR /workspace
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 CAREGATE_MODE=mock
COPY pnpm-workspace.yaml ./
COPY services/ai-agent ./services/ai-agent
COPY knowledge-base ./knowledge-base
COPY evaluations/fixtures ./evaluations/fixtures
RUN pip install --no-cache-dir --require-hashes -r services/ai-agent/requirements.lock && pip install --no-cache-dir --no-deps ./services/ai-agent && useradd --uid 10001 --create-home caregate
# Use repository source so versioned assets resolve identically to native development.
ENV PYTHONPATH=/workspace/services/ai-agent/src
USER caregate
EXPOSE 3002
CMD ["python", "-m", "caregate_agent.cli", "serve", "--host", "0.0.0.0"]
