# BIB Photo Finder

An open-source, self-hostable photo search system for running events. Runners find event photos by bib number, including photos containing multiple runners.

## Project status

**Early foundation / MVP planning.** AI recognition, Google Drive import, Cloudflare R2 storage, and runner search are not implemented yet.

## Core principles

- Event organizers configure their own race categories, distances, units, bib prefixes, and validation rules.
- No fixed distance-to-prefix mapping and no assumptions that bibs encode gender or distance.
- A single photo may be indexed under multiple bib numbers.
- Uncertain readings are marked **Needs Review**; the system must not guess.
- Keep original Google Drive files unchanged. Import copies to Cloudflare R2; never move, rename, or delete Drive originals.
- Store photo files in R2 and searchable metadata in Supabase.
- Support resumable batch processing, retries, duplicate detection, and manual correction.
- Isolate each organizer's data.

## Planned stack

- React + Vite
- Supabase (authentication and metadata)
- Cloudflare R2 (photo objects)
- Google Drive API (photographer intake)
- Pluggable open-source BIB detection and OCR worker

Model and dependency licenses will be reviewed before redistribution.

## Local development

Requirements: Node.js 20+ and npm.

```bash
npm install
cp .env.example .env
npm run dev
```

The initial UI runs without Supabase credentials. Backend integration will be added in later milestones.

## Configuration

Copy `.env.example` to `.env`. Never commit real credentials. Do not expose Supabase service-role keys, R2 secrets, or Google credentials in browser code.

## MVP validation

Start with one organizer, one event, and 50–100 representative photos. Measure real-world recognition accuracy before making accuracy claims or scaling to thousands of images.

## Roadmap

1. Project foundation and organizer/event configuration
2. Secure Google Drive import to R2 with pause/resume/retry
3. BIB detection, OCR, configurable validation, and confidence scoring
4. Human review and multi-BIB photo indexing
5. Runner BIB search and gallery
6. Self-hosting documentation and release

## Contributing

Issues and pull requests are welcome. Security-sensitive configuration must never be committed.

## License

MIT. See [LICENSE](LICENSE).
