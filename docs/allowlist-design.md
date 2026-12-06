# Allowlist design for `--allowlist`

Status: proposed design; implementation requires maintainer agreement on the
open decisions below.

## Purpose and scope

An allowlist suppresses findings for explicitly approved dependency names in a
single `package.json` audit. It does not alter dependency discovery, package
metadata, audit-lockfile behavior, or the built-in lookalike catalogue. It is a
review exception, not proof that a package is safe. The default remains no
allowlist, and the audit remains offline and deterministic.

## File format

Use a separate UTF-8 JSON file containing one top-level object with a required
`packages` array of exact npm package names:

```json
{
  "packages": [
    "left-pad",
    "@acme/internal-utils"
  ]
}
```

Names are literal and case-sensitive; entries are neither globs nor regular
expressions. Validate that the root is an object, `packages` is an array, and
each entry is a non-empty valid package name. Reject malformed JSON, invalid
entries, duplicates, and unknown top-level keys with a concise diagnostic and
exit status 2, consistent with other CLI input errors. Empty `packages` is
valid. Do not support reason/expiry fields in the first version; those need a
separate review and policy design.

## Matching and precedence

Only an exact full dependency name matches, including the complete scope for a
scoped name. An allowlist entry for `foo` does not match `@scope/foo`, and an
entry for `@scope/foo` does not match `foo`. Do not normalize case, remove
scopes, or use prefix/sub-string matching.

Apply the allowlist only after computing findings. Suppress the dependency's
findings from the currently supported `audit package.json` checks, including
lookalike and risky lifecycle-script findings, while leaving all other
packages unaffected. A matching allowlist entry has precedence over those
findings; it must not hide invalid manifest structure, invalid CLI arguments,
or allowlist parse/validation errors. Do not print a finding for a suppressed
package in either text or JSON output. Keep exit status consistent with the
remaining unsuppressed findings.

Allowlist entries that match no declared dependency have no effect. The first
version should report them as an informational warning (without changing the
exit status), so misspellings are visible; confirm this UX decision before
implementation. For a dependency appearing in multiple dependency sections,
match the full name consistently across occurrences.

## CLI behavior

Proposed syntax: `node src/index.js audit package.json --allowlist path/to/allowlist.json`.
The option may appear before or after the manifest path, following existing
option-order behavior. It is accepted only by `audit`, not by `audit-lockfile`.
When omitted, behavior and output remain byte-for-byte unchanged. Resolve the
provided file path relative to the invoking process's current working directory,
not relative to the manifest or allowlist file. Missing/unreadable files and
invalid content are input errors (status 2); no network access or implicit
allowlist discovery occurs.

## Initial test matrix

| Case | Expected result |
| --- | --- |
| No option | Existing findings, output and exit code unchanged |
| Exact unscoped entry suppresses a lookalike | Finding omitted; status reflects remaining findings |
| Exact entry suppresses risky-script finding | Finding omitted in text and JSON |
| Entry for `foo` with dependency `@scope/foo` | No suppression |
| Entry for `@scope/foo` with dependency `foo` | No suppression |
| One listed name, another risky dependency | Only listed dependency suppressed |
| Dependency repeated across sections | All occurrences handled consistently |
| Unused entry | Informational warning; status unchanged (pending UX decision) |
| Empty packages array | Valid; equivalent findings to empty allowlist |
| Malformed JSON, wrong root/field/entry type, empty/invalid name, duplicate | Concise input diagnostic; status 2 |
| Unknown top-level key | Concise input diagnostic; status 2 |
| Missing or unreadable allowlist | Concise input diagnostic; status 2 |
| Option before/after manifest | Equivalent result |
| `audit-lockfile --allowlist ...` | Rejected as unsupported option; status 2 |
| Invalid manifest alongside valid allowlist | Existing manifest validation; no finding suppression |
| Suppressed and unsuppressed findings in JSON mode | JSON contains only unsuppressed findings, valid schema |
| No suppressed findings | Existing output unchanged |

## Decisions needed before implementation

1. Approve the JSON shape (`{"packages": [...]}`) and strict unknown-key policy.
2. Confirm whether unused entries should warn, remain silent, or be errors.
3. Confirm that the first version suppresses both current finding classes and
   applies only to `audit package.json`.
4. Confirm whether duplicate entries should be rejected or deduplicated.

Until these decisions are agreed, do not implement `--allowlist`. Update this
design and its test matrix first; then implement the agreed contract with CLI
regression tests and user documentation.
