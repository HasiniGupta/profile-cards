
// Profile Cards: server-side profile creation and storage.

const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const { createStore } = require('./store');

const app = express();
const PORT = process.env.PORT || 3000;
const profiles = createStore(path.join(__dirname, 'data', 'profiles.json'), []);

const LIMITS = { name: 60, bio: 280, skills: 8, skill: 24 };
const COLORS = ['#4f46e5', '#0f766e', '#b45309', '#be185d', '#1d4ed8', '#6d28d9', '#047857', '#9f1239'];
const LINK_LABELS = { github: 'GitHub', linkedin: 'LinkedIn', website: 'Website' };

app.use(express.json({ limit: '20kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Clean text
function cleanText(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
}

// Generate initials
function initialsOf(name) {
  const words = name.split(' ').filter(Boolean);
  const first = [...words[0]][0] || '';
  const last = words.length > 1 ? [...words[words.length - 1]][0] : '';
  return (first + last).toUpperCase();
}

// Generate unique profile URL
function slugify(name) {
  const base = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'profile';
  return `${base}-${crypto.randomBytes(2).toString('hex')}`;
}

// Choose card colour
function colorFor(name) {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return COLORS[hash % COLORS.length];
}

// Escape HTML
function escapeHtml(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value).replace(/[&<>"']/g, ch => entities[ch]);
}

// Validate web addresses
function webAddress(value, hosts) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (hosts && !hosts.some(h => url.hostname === h || url.hostname.endsWith(`.${h}`))) return null;
    return url.href;
  } catch {
    return null;
  }
}

// TODO 1: Normalize skills
function normalizeSkills(value) {
  const items = Array.isArray(value)
    ? value
    : typeof value === 'string' ? value.split(',') : [];

  const seen = new Set();
  return items.map(cleanText).filter(skill => {
    if (!skill || skill.length > LIMITS.skill) return false;
    const key = skill.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, LIMITS.skills);
}

// TODO 2: Validate and read profile details
function readProfile(body) {
  body = body && typeof body === 'object' && !Array.isArray(body) ? body : {};

  const errors = {};
  const name = cleanText(body.name);
  const bio = cleanText(body.bio);
  const rawSkills = body.skills;
  const skills = normalizeSkills(rawSkills);

  if (!name) errors.name = 'Please enter your name.';
  else if (name.length > LIMITS.name) errors.name = 'Name must be 60 characters or fewer.';

  if (bio.length > LIMITS.bio) errors.bio = 'Bio must be 280 characters or fewer.';

  if (typeof rawSkills === 'string' && rawSkills.split(',').filter(s => cleanText(s)).length > LIMITS.skills) {
    errors.skills = 'You can enter up to 8 skills.';
  }

  if (Array.isArray(rawSkills) && rawSkills.length > LIMITS.skills) {
    errors.skills = 'You can enter up to 8 skills.';
  }

  const links = {};
  const inputLinks = body.links && typeof body.links === 'object' ? body.links : {};

  for (const key of Object.keys(LINK_LABELS)) {
    const value = cleanText(inputLinks[key]);
    if (!value) {
      links[key] = '';
      continue;
    }

    const hosts = key === 'github' ? ['github.com']
      : key === 'linkedin' ? ['linkedin.com'] : undefined;

    const validUrl = webAddress(value, hosts);
    if (!validUrl) {
      errors[key] = `Please enter a valid ${LINK_LABELS[key]} address.`;
    } else {
      links[key] = validUrl;
    }
  }

  return { errors, profile: { name, bio, skills, links } };
}

// HTML page frame
function pageShell(title, body) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <link rel="stylesheet" href="/style.css">
</head>
<body class="card-page">
  <main>
    ${body}
    <p class="back"><a href="/">Make your own card</a></p>
  </main>
</body>
</html>`;
}

// TODO 4: Build the shareable profile card
function renderCardPage(p) {
  const bio = p.bio
    ? `<p class="card-bio">${escapeHtml(p.bio)}</p>` : '';

  const skills = p.skills.length
    ? `<ul class="chips">${p.skills.map(skill => `<li>${escapeHtml(skill)}</li>`).join('')}</ul>` : '';

  const links = Object.keys(LINK_LABELS)
    .filter(key => p.links[key])
    .map(key => `<a class="card-link" href="${escapeHtml(p.links[key])}" target="_blank" rel="noopener noreferrer">${LINK_LABELS[key]}</a>`)
    .join('');

  const linkSection = links ? `<div class="card-links">${links}</div>` : '';

  const cardHtml = `
    <article class="card" style="--card-color: ${escapeHtml(p.color)}">
      <div class="card-band"></div>
      <div class="avatar" aria-hidden="true">${escapeHtml(p.initials)}</div>
      <h1 class="card-name">${escapeHtml(p.name)}</h1>
      ${bio}
      ${skills}
      ${linkSection}
    </article>`;

  return pageShell(`${p.name}: profile card`, cardHtml);
}

// Get recently created profiles
app.get('/api/profiles', (req, res) => {
  const list = profiles.all()
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 12)
    .map(p => ({ ...p, url: `/p/${p.slug}` }));

  res.json(list);
});

// TODO 3: Save a new profile
app.post('/api/profiles', (req, res) => {
  const { errors, profile } = readProfile(req.body);

  if (Object.keys(errors).length > 0) {
    return res.status(400).json({
      error: 'Please fix the marked fields.',
      fields: errors
    });
  }

  const slug = slugify(profile.name);

  const newProfile = {
    ...profile,
    id: crypto.randomUUID(),
    slug,
    initials: initialsOf(profile.name),
    color: colorFor(profile.name),
    createdAt: new Date().toISOString()
  };

  const allProfiles = profiles.all();
  allProfiles.push(newProfile);
  profiles.save(allProfiles);

  res.status(201).json({
    ...newProfile,
    url: `/p/${slug}`
  });
});

// Open an individual profile page
app.get('/p/:slug', (req, res) => {
  const profile = profiles.all().find(p => p.slug === req.params.slug);

  if (!profile) {
    return res.status(404).send(
      pageShell('Card not found', '<h1>Card not found</h1><p>There is no card at this address.</p>')
    );
  }

  res.send(renderCardPage(profile));
});

// API not found
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'There is no API route at this address.' });
});

// Error handling
app.use((err, req, res, next) => {
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({
    error: status >= 500 ? 'Something went wrong on the server.' : err.message
  });
});

// Start server
app.listen(PORT, () => {
  console.log(`Profile Cards is running at http://localhost:${PORT}`);
});
