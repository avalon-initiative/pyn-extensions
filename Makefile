.DEFAULT_GOAL := help

.PHONY: help check

help: ## List targets
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-10s %s\n", $$1, $$2}'

check: ## Repository-wide checks (manifests and versions)
	python3 -I scripts/check-manifests.py
