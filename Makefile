.DEFAULT_GOAL := help

.PHONY: help check check-vscode check-schemas dev dev-down

PYTHON ?= python3
VENV := .venv

$(VENV):
	$(PYTHON) -m venv $(VENV)
	$(VENV)/bin/pip install --quiet 'jsonschema>=4.23'

dev: ## Start a local pyn server with a sample project (DEV_ARGS=--docker for the release image)
	$(PYTHON) -I scripts/devserver.py up $(DEV_ARGS)

dev-down: ## Stop the local server and delete its data
	$(PYTHON) -I scripts/devserver.py down

check-schemas: $(VENV) ## Examples and the running dev server's output match shared/schemas
	$(VENV)/bin/python -I scripts/check-schemas.py --live

help: ## List targets
	@grep -hE '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-10s %s\n", $$1, $$2}'

check: ## Repository-wide checks (manifests and versions)
	python3 -I scripts/check-manifests.py

check-vscode: ## VS Code extension: install, compile and unit tests
	cd vscode && npm ci --no-audit --no-fund && npm test
