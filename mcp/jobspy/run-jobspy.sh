#!/bin/sh
# Emulates: docker run --rm jobspy <args...>
# Node wrapper uses DOCKER_CMD as the command prefix.
shift 3
exec /opt/portfolio-studio/mcp/jobspy/.venv/bin/python \
  /opt/portfolio-studio/mcp/jobspy/jobspy/main.py "$@"
