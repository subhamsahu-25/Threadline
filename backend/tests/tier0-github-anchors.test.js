import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { collectGithubDocuments } from '../src/services/ingest/github.js';
import { env } from '../src/config/env.js';

const REPO = 'https://api.github.com/repos/acme/rocket';

function json(body) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

describe('github comment anchors and commit authorship', () => {
  let originalFetch;
  let originalAllowed;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    originalAllowed = env.githubAllowedRepos;
    env.githubAllowedRepos = ['acme/rocket'];
    globalThis.fetch = vi.fn(async (url) => {
      const target = String(url);
      if (target === REPO) {
        return json({
          full_name: 'acme/rocket',
          html_url: 'https://github.com/acme/rocket',
          pushed_at: '2026-11-05T00:00:00Z',
        });
      }
      if (target.endsWith('/readme')) {
        return new Response('# Rocket\nA billing service.', { status: 200 });
      }
      if (target.includes('/issues?')) {
        return json([
          {
            number: 7,
            title: 'Which database should billing use?',
            state: 'open',
            user: { login: 'vikram' },
            created_at: '2026-11-01T00:00:00Z',
            labels: [],
            comments: 1,
            html_url: 'https://github.com/acme/rocket/issues/7',
            body: 'We need to pick a store.',
          },
        ]);
      }
      if (target.includes('/issues/7/comments')) {
        return json([
          {
            id: 9_901,
            user: { login: 'rohan' },
            created_at: '2026-11-02T00:00:00Z',
            body: 'We chose Postgres because of pgvector support.',
            html_url: 'https://github.com/acme/rocket/issues/7#issuecomment-9901',
          },
        ]);
      }
      if (target.includes('/pulls?')) return json([]);
      if (target.includes('/commits?')) {
        return json([
          {
            sha: 'abc1234567',
            commit: {
              message: 'Add billing retry queue',
              author: {
                date: '2026-11-03T00:00:00Z',
                name: 'Rohan Mehta',
                email: 'rohan@example.com',
              },
            },
            author: { login: 'rohan' },
          },
          {
            sha: 'def7654321',
            commit: {
              message: 'Wire refund webhook',
              author: {
                date: '2026-11-04T00:00:00Z',
                name: 'Ananya Rao',
                email: 'ananya@example.com',
              },
            },
            author: { login: 'ananya' },
          },
        ]);
      }
      return json([]);
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    env.githubAllowedRepos = originalAllowed;
  });

  it('stores every issue comment as its own anchored document', async () => {
    const documents = await collectGithubDocuments('acme/rocket');
    const comment = documents.find((entry) => entry.kind === 'github_comment');
    expect(comment).toBeTruthy();
    expect(comment.author).toBe('rohan');
    expect(comment.rawText).toContain('pgvector');
    expect(comment.locator.url).toBe(
      'https://github.com/acme/rocket/issues/7#issuecomment-9901',
    );
    expect(comment.meta.commentId).toBe('9901');
    expect(comment.meta.issueNumber).toBe(7);
    expect(new Date(comment.occurredAt).toISOString()).toBe('2026-11-02T00:00:00.000Z');
  });

  it('stores each commit with its author identity for bus-factor analysis', async () => {
    const documents = await collectGithubDocuments('acme/rocket');
    const commits = documents.filter((entry) => entry.kind === 'github_commit');
    expect(commits).toHaveLength(2);
    const rohan = commits.find((entry) => entry.sha === 'abc1234' || entry.meta.sha === 'abc1234567');
    expect(rohan.author).toBe('rohan');
    expect(rohan.meta.authorEmail).toBe('rohan@example.com');
    expect(rohan.locator.url).toBe('https://github.com/acme/rocket/commit/abc1234567');
    expect(rohan.rawText).toContain('Add billing retry queue');
    expect(commits.map((entry) => entry.author).sort()).toEqual(['ananya', 'rohan']);
  });
});
