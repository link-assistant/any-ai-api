import { describe, it, expect } from 'test-anywhere';

import {
  formatLinksNotation,
  parseLinksNotation,
} from '../src/links-notation.js';

describe('links notation parsing', () => {
  it('reads keyed and unkeyed sections into objects and arrays', () => {
    const text = [
      'config:',
      '  name my gateway',
      '  port 3000',
      '  models models_link',
      '',
      'models_link:',
      '  gpt-4o',
      '  claude',
    ].join('\n');
    expect(parseLinksNotation(text, 'config.lino')).toEqual({
      name: 'my gateway',
      port: 3000,
      models: ['gpt-4o', 'claude'],
    });
  });

  it('reads scalars, quotes, comments, and empty collections', () => {
    const text = [
      '# leading comment',
      'config:',
      '  flag true',
      '  off false',
      '  nothing null',
      '  ratio 0.5',
      '  negative -12',
      '  greeting "hello world"',
      '  empty config_empty',
      '  list config_list',
      '',
      'config_empty:',
      '',
      'config_list:',
      '  ()',
    ].join('\n');
    expect(parseLinksNotation(text, 'config.lino')).toEqual({
      flag: true,
      off: false,
      nothing: null,
      ratio: 0.5,
      negative: -12,
      greeting: 'hello world',
      empty: {},
      list: [],
    });
  });

  it('returns null for an empty document', () => {
    expect(parseLinksNotation('# only a comment\n\n', 'config.lino')).toBe(
      null
    );
  });

  it('rejects malformed documents with the file path', () => {
    expect(() => parseLinksNotation('orphan value', 'a.lino')).toThrow(
      /a\.lino: line 1 is outside any link/
    );
    expect(() =>
      parseLinksNotation('a:\nb:\n  x 1\na:\n  y 2', 'a.lino')
    ).toThrow(/duplicate link "a"/);
    expect(() => parseLinksNotation('a:\n  b c\n  d', 'a.lino')).toThrow(
      /mixes keyed and unkeyed entries/
    );
    expect(() => parseLinksNotation(42)).toThrow(TypeError);
  });

  it('rejects nesting deeper than the supported depth', () => {
    const lines = [];
    for (let level = 0; level < 40; level += 1) {
      lines.push(`link${level}:\n  value link${level + 1}`);
    }
    const text = lines.join('\n\n').concat('\n\nleaf:');
    expect(() => parseLinksNotation(text, 'a.lino')).toThrow(/nest deeper/);
  });
});

describe('links notation formatting', () => {
  it('writes objects, arrays, and scalars as links', () => {
    const value = {
      kind: 'echo',
      models: ['one', 'two words'],
      port: 3000,
      flag: true,
      empty: {},
      list: [],
    };
    const text = formatLinksNotation(value, { id: 'provider' });
    expect(parseLinksNotation(text, 'provider.lino')).toEqual(value);
  });

  it('round-trips nested gateway configuration', () => {
    const config = {
      providers: [
        { kind: 'echo', models: ['one', 'two words'] },
        { id: 'openai', models: ['gpt-4o'] },
      ],
      aliases: { fast: 'echo' },
      fallbacks: { 'gpt-4o': ['groq/llama'] },
      useEnv: false,
      port: 3000,
    };
    const text = formatLinksNotation(config, { id: 'config' });
    expect(parseLinksNotation(text, 'config.lino')).toEqual(config);
  });

  it('quotes values that would otherwise change meaning', () => {
    const text = formatLinksNotation(
      { name: 'my gateway', note: "it's 42", version: '3000' },
      { id: 'doc' }
    );
    expect(parseLinksNotation(text, 'doc.lino')).toEqual({
      name: 'my gateway',
      note: "it's 42",
      version: '3000',
    });
  });

  it('rejects scalars and empty ids', () => {
    expect(() => formatLinksNotation(5)).toThrow(TypeError);
    expect(() => formatLinksNotation({}, { id: '' })).toThrow(TypeError);
  });
});
