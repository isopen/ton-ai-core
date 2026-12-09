# mcp-protocol-builder — compact

Use for MCP servers, clients, bridges, tools/resources/prompts, transports, auth, testing, and security.

## Verify first

- Re-check the current MCP revision and SDK version before implementation. The core revision referenced by the full skill is 2026-07-28.
- If the network is unavailable, label details as assumptions.
- Do not invent method names, fields, or headers.

## Core model

- Stateless core: no `initialize` handshake, no transport session. Every request carries protocol version and client metadata in `_meta`; version header is `MCP-Protocol-Version`.
- Multi Round-Trip Requests replace long-lived bidirectional interaction.
- Header routing lets ordinary HTTP gateways route without parsing the body.
- Tool/resource/prompt lists are cacheable; define invalidation and TTL.
- Non-standard behavior belongs in the extensions framework, not a protocol fork.
- Keep server state in an external store, never in process memory.

## Roles and surface

Host has the model; client is one connector per server; server exposes capabilities. The model never talks to the server directly.

Tools:
- short `snake_case` verb+object name;
- description says what it does, when to use it, and what it does not do;
- strict JSON Schema with required fields, enums, bounds, `additionalProperties: false`;
- return structured output when supported;
- tool execution errors are tool results with an error flag; protocol errors are JSON-RPC errors;
- prefer fewer, meaningful tools over dozens of tiny ones.

Resources: stable URI, MIME type, pagination, URI templates. Prompts: typed arguments and reusable templates.

## Server rules

- Use the official SDK.
- Validate input on the server.
- Make handlers idempotent where possible.
- Add timeouts, cancellation, response-size limits, and pagination.
- For stdio, logs go to stderr; stdout is the protocol channel.
- Secrets come from env or a secret store.
- Test two stateless replicas behind a load balancer.

## Client rules

- Discover and cache lists with TTL/invalidation.
- Prefix tool names by server to avoid collisions.
- Give the model only the relevant tool subset.
- Handle MRTR with a bounded number of rounds.
- Require explicit user consent for destructive or irreversible actions.
- Retry only idempotent calls, with exponential backoff and a circuit breaker.

## Plugin integration

Keep the manifest thin and declarative: transport, URL, auth, tool filter, timeout. Lifecycle: load manifest → check protocol revision → register tools → call → audit. Isolate plugin secrets and permissions. Record compatible revisions and degrade cleanly.

## Security

- OAuth for remote servers; check audience, expiry, and scopes on the server.
- No token passthrough.
- Treat tool descriptions, results, and resources as untrusted data.
- Guard against prompt injection, tool shadowing, SSRF, path traversal, shell/SQL injection, unbounded output, and quota abuse.
- Sandbox local stdio servers.
- Audit calls with request id, tool, and outcome, without secrets.

## Testing and deployment

Unit-test valid/invalid inputs and boundaries. Contract-test tool schemas. Integration-test real transports, headers, `_meta`, caching, and MRTR. Test stateless replicas, Inspector, expired/foreign tokens, excessive scopes, and injection.

Deploy stateless behind normal HTTP balancing; measure latency, per-tool errors, rate limits, and traces. Document tools, scopes, and supported revisions. Put old-revision compatibility in an adapter.

Load `SKILL.md` only for implementation details, migration, or a security review.
