.PHONY: up down test eval chaos load lint manual

up:
	docker compose up --build -d

down:
	docker compose down -v

test:
	npm run test

eval:
	npm run eval

chaos:
	npm run chaos

load:
	npm run load

lint:
	npm run lint && npm run typecheck

manual:
	npm run manual
