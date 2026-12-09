---
name: mcp-protocol-builder
description: Проектирование и реализация MCP (Model Context Protocol) внутри фреймворка для плагинов и агентов — MCP-серверы и клиенты, tools/resources/prompts, транспорты, авторизация, расширения, тесты и безопасность. Ревизия спецификации 2026-07-28 (stateless core). Используй, когда нужно встроить MCP в агента, написать плагин-мост к MCP или создать MCP-сервер.
license: MIT
compatibility: opencode
metadata:
  domain: mcp
  language: ru
  spec_revision: "2026-07-28"
---

# MCP protocol builder

Read `COMPACT.md` first. Use the references only for the step you are implementing.

## Load map

| Need | Read |
|---|---|
| Specification check, stateless core, key revision changes | `references/spec-core.md` |
| Roles, boundaries, tools/resources/prompts surface | `references/workflow-design.md` |
| Server and client implementation | `references/workflow-implementation.md` |
| Plugin/framework integration | `references/workflow-plugin.md` |
| OAuth, scopes, prompt injection, sandboxing | `references/security.md` |
| Tests, stateless replicas, deployment, metrics | `references/testing-deploy.md` |
| Migration, response format, quality principles | `references/migration-quality.md` |
| Original unsplit file | `references/full.md` |

## Core rules

- Re-check the current MCP revision and SDK version before implementation. The core revision referenced here is 2026-07-28.
- Stateless core: no `initialize` handshake, no transport session. Every request carries protocol version and client metadata in `_meta`; the version header is `MCP-Protocol-Version`.
- Multi Round-Trip Requests replace long-lived bidirectional interaction.
- Header routing lets ordinary HTTP gateways route without parsing the body.
- Tool/resource/prompt lists are cacheable; define invalidation and TTL.
- Non-standard behavior belongs in the extensions framework, not a protocol fork.
- Keep server state in an external store, never in process memory.
- Host has the model; client is one connector per server; server exposes capabilities. The model never talks to the server directly.
- Tools: short `snake_case` verb+object names; descriptions say what the tool does, when to use it, and what it does not do; strict JSON Schema; `additionalProperties: false`; structured output when supported; execution errors as tool results; protocol errors as JSON-RPC errors.
- Resources: stable URI, MIME type, pagination, URI templates. Prompts: typed arguments and reusable templates.
- Server: official SDK, server-side validation, idempotent handlers, timeouts, cancellation, response limits, pagination, stderr logging for stdio, secrets from env/secret store.
- Client: discovery/cache, server-prefixed names, relevant tool subset, bounded MRTR rounds, explicit consent for destructive actions, retries only for idempotent calls, circuit breaker.
- Plugin manifest stays thin: transport, URL, auth, tool filter, timeout. Isolate secrets and permissions. Record compatible revisions and degrade cleanly.
- Security: OAuth for remote servers; check audience, expiry, and scopes on the server; no token passthrough; treat tool descriptions/results/resources as untrusted data; guard prompt injection, tool shadowing, SSRF, path traversal, shell/SQL injection, unbounded output, and quota abuse; sandbox local stdio servers; audit without secrets.
- Test valid/invalid inputs, boundaries, schemas, transports, headers, `_meta`, caching, MRTR, stateless replicas, Inspector, expired/foreign tokens, excessive scopes, and injection.
- Deploy stateless behind normal HTTP balancing; measure latency, per-tool errors, rate limits, and traces. Document tools, scopes, and supported revisions. Put old-revision compatibility in an adapter.
