export interface GoogleAccountIdentity {
  email: string | null;
  profileName: string | null;
}

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const GENERIC_NAMES = new Set(["account", "google", "google account", "profile", "profile picture"]);

function isProfileName(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return normalized.length > 0 && !GENERIC_NAMES.has(normalized) && !EMAIL_PATTERN.test(normalized);
}

export function parseGoogleAccountIdentity(
  candidates: readonly (string | null | undefined)[],
): GoogleAccountIdentity | null {
  let email: string | null = null;
  let profileName: string | null = null;

  for (const rawCandidate of candidates) {
    const candidate = rawCandidate?.trim();
    if (!candidate) continue;

    const emailMatch = EMAIL_PATTERN.exec(candidate);
    if (emailMatch) {
      email ??= emailMatch[0];
      const beforeEmail = candidate
        .slice(0, emailMatch.index)
        .replace(/^.*Google Account\s*:\s*/i, "")
        .replace(/^[\s([{,;:-]+|[\s([{,;:-]+$/g, "")
        .trim();
      if (!profileName && isProfileName(beforeEmail)) {
        profileName = beforeEmail;
      }
      continue;
    }

    const possibleName = candidate.replace(/^Google Account\s*:\s*/i, "").trim();
    if (!profileName && isProfileName(possibleName)) {
      profileName = possibleName;
    }
  }

  return email || profileName ? { email, profileName } : null;
}

export function readVisibleGoogleAccountIdentity(doc: Document): GoogleAccountIdentity | null {
  const candidates: string[] = [];
  const elements = doc.querySelectorAll<HTMLElement>(
    '[aria-label*="Google Account" i], [data-account-email]',
  );

  for (const element of Array.from(elements)) {
    if (element.getClientRects().length === 0) continue;
    candidates.push(
      element.getAttribute("aria-label") ?? "",
      element.getAttribute("title") ?? "",
      element.getAttribute("data-account-email") ?? "",
      element.getAttribute("data-name") ?? "",
      element.textContent ?? "",
    );
    for (const image of Array.from(element.querySelectorAll("img[alt]"))) {
      candidates.push(image.getAttribute("alt") ?? "");
    }
  }

  return parseGoogleAccountIdentity(candidates);
}

export function formatGoogleAccountLabel(identity: GoogleAccountIdentity | null): string {
  if (!identity) return "Google account not detected";
  if (identity.profileName && identity.email) {
    if (identity.email.length >= 120) return identity.email.slice(0, 120);
    const nameLimit = 120 - identity.email.length - 3;
    return `${identity.profileName.slice(0, nameLimit)} (${identity.email})`;
  }
  return (identity.email ?? identity.profileName ?? "Google account not detected").slice(0, 120);
}
