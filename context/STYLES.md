## North Star

- Prefer **clear, practical code** over clever code.
- Optimize for **readability + maintainability**, then performance.
- Reduce cognitive load: **extract shared logic**, **name things well**, **avoid duplication**, and **cache repeated remote calls**.
- Be explicit about **data flow**, **side effects**, and **time/ordering** in async code.

---

## General Style

### Formatting & Readability
- Use **small functions** with focused responsibilities.
- Prefer **early returns** over deep nesting.
- Prefer **descriptive names** over abbreviations.
- Avoid “clever” one-liners when they obscure intent.
- Keep business logic near the data it operates on; extract helpers when patterns repeat.

### Error Handling
- Add **guardrails** around boundaries (API calls, AWS SDK calls, parsing).
- Prefer returning **typed errors** or throwing with clear context.
- Include helpful context in logs (method, URL, tenantId, ids).

### Types & Contracts
- Prefer **strong typing** and explicit types at boundaries.
- Fix type issues “the right way” (type augmentation, generics, correct interfaces) rather than casting to `any`.
- Avoid loose JSON `any` blobs unless truly necessary; introduce DTO types when stable.

---

## TypeScript / Node.js Preferences

### Async & Concurrency
- Avoid sequential “accidental serialization” from `reduce(async ...)` when calls can run in parallel.
- Prefer `Promise.all` for concurrency, but:
  - Avoid exploding the number of parallel requests.
  - Use a **concurrency limiter** (e.g., `p-limit`) or a custom pool when needed.
  - Implement **caching/deduping** for repeated “get*” API calls.

**Preferred pattern: dedupe + cache for API calls**
- Introduce a request-level cache like:
  - `Map<string, Promise<T>>` to dedupe in-flight requests
  - `Map<string, T>` for resolved results (if safe)
- Especially for patterns where “getX(id)” is called many times across nested maps.

### Axios Usage
- Use interceptors to:
  - attach auth headers (per tenant)
  - log method + full URL
- Prefer adding `meta` to request config in a type-safe way via module augmentation.

**Type augmentation expectation**
- Extend the correct Axios config type (and ensure TS picks up the `.d.ts` file).
- Avoid `as AxiosRequestConfig` casts unless unavoidable.

### Data Transformations
- Prefer “pipeline” transforms that are easy to read:
  - map/filter/reduce with clear naming
  - avoid nested `Promise.all(await Promise.all(...).flat()...)` when it gets hard to parse
- If transforming nested arrays, prefer:
  - build intermediate arrays
  - name them
  - then flatten

**Prefer:**
- `const items = (await Promise.all(...)).flat();`
over deeply nested inline expressions.

### Pagination
- Prefer extracting shared pagination logic into a reusable helper.
- Prefer “chunked” pagination functions that return `T[][]` if useful, then flatten at the edges.

### Caching Stance
- You asked explicitly about Axios caching: you’re open to caching but want it to be:
  - explicit
  - safe (tenant-aware)
  - easy to reason about

---

## Java / Spring Boot Preferences

### Collections & Streams
- Prefer **Java Streams** for collection operations.
- Favor readability in stream chains:
  - break complex chains into named steps
  - avoid stream chains that become “write-only”
- When validating identifiers, you’ve expressed preference for pragmatic checks (e.g., “characters that could go into a UUID”) vs strict formal regex validation, when appropriate.

### Architecture
- You work in Spring Boot on AWS; prefer patterns that:
  - integrate cleanly with AWS services
  - keep services small, REST-focused, and observable

---

## Testing & Quality Engineering

- Strong emphasis on QE and tests as “user-behavior assertions.”
- Prefer tests that align with UX expectations (especially in web UI contexts).
- Value clear, maintainable test setups over overly abstract harnesses.

---

## AWS / Infrastructure-Aware Coding Habits

- You frequently work with:
  - MSK/Kafka (SASL IAM/SCRAM)
  - EventBridge Pipes, SQS, SNS
  - Textract pipelines
  - EKS operations pain → openness to simpler operational models
- Preferences in infra-adjacent code:
  - explicit configuration
  - clear logging
  - deterministic behavior
  - avoid magic defaults that are hard to debug

---

## Logging & Observability

- Prefer logs that are:
  - structured enough to grep
  - include tenant + request identifiers
  - include endpoint/method
- You value dashboards and observability loops; code should help enable that.

---

## “Do / Don’t” Summary

### Do
- ✅ Extract shared logic into helpers
- ✅ Cache/dedupe repeated API calls
- ✅ Keep async concurrency controlled
- ✅ Prefer readable transformations with named intermediates
- ✅ Make types correct rather than casting
- ✅ Log with useful context (tenantId, ids, method/url)

### Don’t
- ❌ Don’t serialize async work by accident (async reduce patterns)
- ❌ Don’t repeat the same remote `get*` call across nested maps
- ❌ Don’t bury logic in deeply nested inline `Promise.all` expressions
- ❌ Don’t “fix” TS errors with `any` if a real type solution exists

---

## Example Patterns (Canonical)

### 1) In-flight dedupe cache for API getters (TypeScript)
- Use this when `getX(id)` is called repeatedly during a run.

```ts
type Key = string;

export memoizeAsyncByKey<A extends any[], R> = (
  fn: (...args: A) => Promise<R>,
  keyFn: (...args: A) => Key,
) => {
  const inflight = new Map<Key, Promise<R>>();

  return (...args: A): Promise<R> => {
    const key = keyFn(...args);
    const existing = inflight.get(key);
    if (existing) return existing;

    const p = fn(...args).finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  };
}
```
