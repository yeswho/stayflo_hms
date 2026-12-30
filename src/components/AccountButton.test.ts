import { createElement } from 'react';
// @ts-expect-error -- the project has no @types/react-dom; this test only needs renderToString
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AccountButton } from './AccountButton';

// Stands in for a Clerk that has already loaded: the case where the client's first render used to differ
vi.mock('@clerk/nextjs', () => ({ UserButton: () => createElement('div', { 'data-clerk-component': 'UserButton' }) }));

describe('AccountButton', () => {
  it('renders nothing on the server, so hydration matches whether or not Clerk has loaded', () => {
    expect(renderToString(createElement(AccountButton, { userProfileMode: 'modal' }))).toBe('');
  });
});
