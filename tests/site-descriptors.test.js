import { describe, it, expect } from 'test-anywhere';

import {
  SITE_DESCRIPTORS,
  listSiteDescriptors,
  resolveSiteDescriptor,
} from '../src/index.js';

describe('SITE_DESCRIPTORS', () => {
  it('ships the Alice descriptor with the verified selectors', () => {
    expect(SITE_DESCRIPTORS.alice).toEqual({
      url: 'https://alice.yandex.ru/',
      composer: 'textarea.AliceInput-Textarea',
      submit: 'enter',
      answer: '.FuturisMarkdown',
    });
  });

  it('freezes the map and its descriptors', () => {
    expect(Object.isFrozen(SITE_DESCRIPTORS)).toBe(true);
    expect(Object.isFrozen(SITE_DESCRIPTORS.alice)).toBe(true);
  });

  it('lists the descriptor ids', () => {
    expect(listSiteDescriptors()).toContain('alice');
  });
});

describe('resolveSiteDescriptor', () => {
  it('resolves a shipped descriptor by id', () => {
    expect(resolveSiteDescriptor('alice')).toBe(SITE_DESCRIPTORS.alice);
  });

  it('passes descriptor objects through unchanged', () => {
    const site = {
      url: 'https://chat.example.com',
      composer: 'div.composer',
      answer: 'div.answer',
    };
    expect(resolveSiteDescriptor(site)).toBe(site);
  });

  it('throws a helpful error for an unknown id', () => {
    let message = '';
    try {
      resolveSiteDescriptor('no-such-site');
    } catch (error) {
      message = error.message;
    }
    expect(message).toContain('Unknown site descriptor "no-such-site"');
    expect(message).toContain('alice');
  });

  it('rejects object-prototype keys as descriptor ids', () => {
    for (const key of ['constructor', '__proto__', 'toString']) {
      expect(() => resolveSiteDescriptor(key)).toThrow(
        /Unknown site descriptor/
      );
    }
  });

  it('rejects non-string, non-object sites', () => {
    expect(() => resolveSiteDescriptor(42)).toThrow();
    expect(() => resolveSiteDescriptor(undefined)).toThrow();
  });
});
