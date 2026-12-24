---
name: huntflow-add
description: Add one or more candidates to the Huntflow ATS end to end — dedupe, create the applicant, attach the CV, set tags and source, link to a vacancy at the right pipeline stage, and verify every write by reading the records back. Use whenever candidates need to go into Huntflow, from any source (LinkedIn profile, spreadsheet row, website application, Juicebox or other shortlist), and for the rejection and invitation drafts that follow. Triggers on "add this candidate to Huntflow", "add these profiles to the ATS", "put them in Huntflow", or a batch of profiles handed over for intake.
license: MIT
compatibility: Requires Bash, this repo's huntflow.js and add_applicant.py on the machine, and Huntflow API credentials (see the README "Quick start"). Without them the skill can draft and plan, but every write step fails.
metadata:
  author: Da6ka
  version: "1.10.1"
---

# huntflow-add

End-to-end candidate intake for the Huntflow ATS. Wraps `huntflow.js add` and
`add_applicant.py` with the ordering rules and gotchas that the API does not
enforce on its own.

Tag, source, status and vacancy IDs are per-account. Look them up with
`huntflow.js tags`, `sources`, `statuses` and `vacancies --open` instead of
guessing. If `~/.claude/huntflow-local.md` exists, read it first: it holds this
user's account notes (IDs, team rules) and applies on top of everything below.

## Confirm writes

Complete account-wide dedupe and show the concrete intake plan before asking for
confirmation of uploads or Huntflow writes. `add_applicant.py --dry-run` still
uploads the CV for parsing; it is not an offline preview. Extract CV text locally
for a plan before upload authorization. `huntflow.js add` has no dry-run flag.
After a partial failure, read the state and identify any created applicant before
retrying. Never repeat creation blindly.

## Pick the path first

| Situation | Command |
| --- | --- |
| No CV file — LinkedIn URL, spreadsheet row, shortlist entry | `huntflow.js add` |
| A CV file exists — website application, emailed PDF | `add_applicant.py` |

`huntflow.js add` already applies the default tag, resolves the LinkedIn source,
writes questionary fields and links the vacancy in one call. `add_applicant.py`
uploads and parses the CV and links the vacancy. It sets tag and source only when
you pass `--tag-id` and `--source-id` (plus `--linkedin`, `--github`, `--telegram`,
`--location`, `--email2` for questionary fields); without those flags it skips
both, and you make the separate calls below.

It also attaches the CV file to the vacancy-link log entry unless you pass
`--no-link-files`, so the PDF shows up a second time in the vacancy history next
to the comment. The CV is already on the card; pass the flag by default. Put an
application message or its source (channel, handle, date) in `--comment`.

Applications that arrive by email from a website form: use
`huntflow-site-applications` instead.

## Step 1: dedupe before creating anything

```bash
node ~/.claude/utils/huntflow.js search "<email>" --json
node ~/.claude/utils/huntflow.js search "<phone>" --json
node ~/.claude/utils/huntflow.js search "Last" --json
```

Search each contact you have (email exact, phone), then the surname. A name-only
search misses a person who applied under a variant spelling or a changed
surname; a contact match does not.

Search account-wide, not just the target vacancy. If a match comes back, stop
and report it rather than creating a second record. A matching email or phone
is the same person even when the name differs. A person who mass-applied to
several roles already exists.

## Step 2a: add without a CV

```bash
node ~/.claude/utils/huntflow.js add "First" "Last" \
  --vacancy <vid> \
  [--status <sid>] [--position <text>] [--location <text>] \
  [--linkedin <url>] [--github <url>] \
  [--email <addr>] [--email2 <addr>] \
  [--source <src_id>] [--tag <tag_id>] [--no-tag]
```

Defaults that are already correct — do not pass them explicitly:

- `--status` defaults to the first pipeline stage
- `--source` defaults to LinkedIn (resolved by `foreign: "LI"`, not hardcoded)
- `--tag` defaults to `$HUNTFLOW_DEFAULT_TAG_ID` when that is set, otherwise no tag

## Step 2b: add with a CV

```bash
python3 ~/.claude/utils/add_applicant.py --cv <path.pdf> --vacancy-id <vid> --status-id <sid> --no-link-files
```

For a LinkedIn candidate the CV should be LinkedIn's own **Save to PDF** export
(profile → ⋯ → Save to PDF), not a hand-built text file — it carries contacts
and full education that page text does not.

Do not open a CV PDF with the `Read` tool: one PDF came back as ~900K characters of
tool output. Huntflow parses the file on upload, so nothing needs reading. To
check a CV's content, extract text first (`pdftotext <file> -`) and read only that.

If you did not pass `--tag-id` and `--source-id`, set them by hand:

```bash
# tag
POST /accounts/<account>/applicants/<id>/tags  {"tags":[<tag_id>]}

# source, on the RESUME record — get <eid> from applicant.external[0].id
PUT /accounts/<account>/applicants/<id>/externals/<eid> \
  {"account_source":<src_id>,"data":{"body":""},"files":[<file_id>]}
```

List source IDs with `huntflow.js sources`.

## The four gotchas

1. **`tags` is silently dropped on create.** Neither the applicant-create body
   nor `PATCH /applicants/<id>` applies a tag — both return 200 and do nothing.
   Only `POST /applicants/<id>/tags` works. That POST **replaces** the whole set,
   so to remove one tag, re-post the set you want to keep.
2. **The source PUT detaches the CV.** Setting `account_source` without also
   passing `files:[<file_id>]` drops the file from the resume. The applicant
   *summary* always shows `external[].files` as `[]` — verify through the
   external *detail* endpoint instead.
3. **`data` is required on the source PUT.** Omitting it returns
   `400 value_error.missing /data`. `{"body":""}` is a valid empty payload.
4. **`count` caps at 30** on `/applicants` list calls. Page through; a higher
   count is a 400, not a truncated list.

## Status rules

Statuses are global within an account, not per status-group: a group only selects
and orders which ones appear. Get the IDs from `huntflow.js statuses`.

Stage names are custom in every account and can be in any language (Reject may be
called Declined, Отказ, Not a fit). This skill never matches a stage by its name.
It works with three roles, resolved from `huntflow.js statuses`:

- **intake**: the first stage in the list, where new candidates land.
- **reject**: the stage whose type is `trash`. There is exactly one.
- **contacted**: the stage that means "the decline or first message has been
  sent". Its position and name differ per team, so take it from the local notes
  file; if the notes do not say, show the stage list and ask which one it is.

Default flow, used when the local notes file does not describe another:

- Use intake, then contacted, then reject unless the recruiter confirms an
  exception to the team flow.
- A draft is not contact. Move to contacted only with evidence that a message
  was actually sent and with confirmation of the stage update.
- Never reject on your own initiative. If team rules require a sent decline
  and the recruiter's go-ahead, verify both before the rejection move. Ask for
  any missing decision or rejection reason.

A team with a different flow (no contacted stage, or a different order) says so in
the local notes file, which wins over this default.

### Move an existing applicant

With `HUNTFLOW_ACCOUNT_ID` set for the intended account, use
`huntflow.js vacancies --open` to find the open vacancy ID and
`huntflow.js statuses` to identify the target stage ID. For a confirmed
rejection, look up the agreed reason ID with `huntflow.js rejections`.

After the recruiter confirms the move, run:

```bash
node ~/.claude/utils/huntflow.js move <applicant_id> <vacancy_id> <stage_id> [rejection_id]
node ~/.claude/utils/huntflow.js logs <applicant_id> --json
```

Omit the optional reason ID for an ordinary stage change. In the new log
entry for the intended vacancy, verify that `status` matches the target stage
ID and, for a rejection, that `rejection_reason` matches the agreed reason ID.
The plain-text log shows only the date, event type and comment.

## Step 3: verify, then report

Read every record back — a 200 is not proof, given gotcha 1.

```bash
node ~/.claude/utils/huntflow.js applicant <id> --json   # tag, fields
node ~/.claude/utils/huntflow.js resume <id> --json      # source, CV attached
node ~/.claude/utils/huntflow.js logs <id> --json        # stage actually set
```

Report as a table, linking each candidate's name to their profile:

```
https://huntflow.ru/app/my/<org>/search/applicants/{id}?q={url-encoded name}
```

`<org>` is the nickname in your Huntflow URL. The `q` parameter is required —
without it the page loads a blank search shell.

## Drafts that follow

Rejection and invitation emails are **drafted, never sent**. Address the
candidate directly, not a shared forwarding address. Leave drafts bare — no
signature; the recruiter adds theirs in the mail UI and deletes drafts themselves.

When reading *why* someone was declined, the reason is the `rejection_reason`
dictionary ID on the reject log entry — the `comment` field is usually empty, so
a log dump showing only status and comment reads as "no reason recorded" and is
wrong. Ask which reason applies rather than inferring it
(`huntflow.js rejections` lists them).
