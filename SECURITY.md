# Security

Please report vulnerabilities privately, not in a public issue: open the repository's **Security** tab and choose **Report a vulnerability** (GitHub Security Advisories).

## What is not trusted

The page reads two kinds of input that someone else may have written:

- **Brain files** (JSON) loaded in the laboratory: `src/ui/files.js`.
- **Challenge links** (`#race=dg1.…`): `src/ui/link.js`.

Reports about either are especially welcome: for example, one that runs code, or that freezes or breaks the page instead of being rejected.
