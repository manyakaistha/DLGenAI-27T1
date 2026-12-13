# Local content workflow

The site content lives in `public/content/site.yaml`. Keep its top-level `site`, `navigation`, `announcements`, `milestones`, `resources`, `course`, `faqs`, and `design` values intact. Editable announcement, milestone, and resource values are served from the local API so the site UI can update the same YAML file.

## Run the development server

Install the project dependencies, including the `yaml` npm package, then run:

```sh
node scripts/dev.mjs
```

The server binds only to `127.0.0.1` on port `4173`. Set `PORT` to choose another local port. It serves workspace files, maps `/content/...` to `public/content/...`, and provides:

- `GET /api/content` for parsed content as JSON
- `GET /content/site.yaml` for the source YAML
- `POST /api/update` for a local edit

The update request body has this shape:

```json
{
  "collection": "announcements",
  "id": "release-note",
  "field": "title",
  "value": "New title",
  "strikethrough": true
}
```

`strikethrough` is required and must be a boolean. When true, the previous field value is appended to that item's `history` with the field name and current date (`YYYY-MM-DD`). When false, the value is replaced without adding history. Resource `url` values may be empty while unpublished, use a supported native hash route, or use HTTP or HTTPS. Pending resources render without an anchor. Updates are written atomically.

## Update from the command line

Use the same collection, item ID, editable field, and new string value. The command always asks the exact question below and requires `yes` or `no`:

```sh
node scripts/update.mjs --collection announcements --id release-note --field title --value "New title"
```

The CLI edits the YAML in the current working directory. It follows the same history rules and validation as the HTTP API.

## Validate the workflow

Run the real local-server integration check:

```sh
node scripts/check-content.mjs
```

It creates an isolated temporary workspace, starts the server on an ephemeral local port, exercises both API history choices and validation, runs both CLI answers, then removes the temporary files. Run `npm run build` for the static frontend and standalone demos. Run `npm run check:content` to validate native handbook content and exclude obsolete term material. Native `course` text can be edited directly in YAML; the Content studio currently edits announcements, milestones, and resource fields.
