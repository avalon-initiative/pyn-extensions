.DEFAULT_GOAL := help

.PHONY: help check check-vscode check-schemas dev dev-down godot check-godot check-godot-live package-godot check-godot-package check-vscode-live

PYTHON ?= python3
GODOT ?= godot
export GODOT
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

check-vscode: ## VS Code extension: install, compile, unit tests and bundle
	cd vscode && npm ci --no-audit --no-fund && npm test && npm run bundle

godot: ## Open the sample project in Godot with the add-on (after `make dev`)
	$(PYTHON) -I scripts/devserver.py godot

check-godot: ## Godot add-on: unit tests (GODOT=path/to/godot)
	$(GODOT) --headless --path godot --import
	$(GODOT) --headless --path godot -s res://tests/run.gd

check-godot-live: ## Godot add-on against the running dev server
	$(PYTHON) -I scripts/devserver.py godot --headless --import
	$(PYTHON) -I scripts/devserver.py godot --headless -s $(CURDIR)/godot/tests/live.gd

package-godot: ## Godot add-on: build dist/pyn-godot-<version>.zip
	python3 -I scripts/package-godot.py

check-godot-package: package-godot ## Godot add-on: the zip loads in an empty project with no errors (GODOT=path/to/godot)
	python3 -I scripts/check-godot-package.py $(GODOT) dist/pyn-godot-$$(sed -n 's/^version="\(.*\)"/\1/p' godot/addons/pyn/plugin.cfg).zip

check-vscode-live: ## VS Code extension in a real VS Code against the dev server (VSCODE_VERSION, XVFB="xvfb-run -a")
	cd vscode && npm ci --no-audit --no-fund && npm run bundle && npx tsc -p . && $(XVFB) node out/host/run.js
