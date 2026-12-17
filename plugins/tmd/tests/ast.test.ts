import { entitiesToAst, parseTmdAst, renderCommonMarkAst } from '../src/ast';

describe('tmd AST: entities', () => {
  test('bold, italic, code and newlines build inline nodes', () => {
    const text = 'hello bold\ncode';
    const ast = entitiesToAst(text, [
      { _: 'messageEntityBold', offset: 6, length: 4 },
      { _: 'messageEntityCode', offset: 11, length: 4 },
    ]);
    expect(ast).toEqual([
      { kind: 'text', value: 'hello ' },
      { kind: 'strong', children: [{ kind: 'text', value: 'bold' }] },
      { kind: 'br' },
      { kind: 'code', children: [{ kind: 'text', value: 'code' }] },
    ]);
  });

  test('custom emoji entity becomes a customEmoji node', () => {
    const ast = entitiesToAst('hi ❤', [{ _: 'messageEntityCustomEmoji', offset: 3, length: 1, document_id: '42' }]);
    expect(ast).toEqual([
      { kind: 'text', value: 'hi ' },
      { kind: 'customEmoji', docId: '42', alt: '❤' },
    ]);
  });

  test('pre entity becomes a codeBlock with language', () => {
    const ast = entitiesToAst('a: ${x}', [{ _: 'messageEntityPre', offset: 0, length: 7, language: 'ts' as any }]);
    expect(ast).toEqual([{ kind: 'codeBlock', value: 'a: ${x}', lang: 'ts' }]);
  });

  test('links sanitize unsafe urls', () => {
    const ast = entitiesToAst('x', [{ _: 'messageEntityTextLink', offset: 0, length: 1, url: 'javascript:alert(1)' }]);
    expect(ast).toEqual([{ kind: 'link', href: '#', children: [{ kind: 'text', value: 'x' }] }]);
  });

  test('Telegram textUrl, url and email entities become links', () => {
    const text = 'site example.com mail@example.com';
    const ast = entitiesToAst(text, [
      { _: 'messageEntityTextUrl', offset: 0, length: 4, url: 'https://example.org/a' },
      { _: 'messageEntityUrl', offset: 5, length: 11 },
      { _: 'messageEntityEmail', offset: 17, length: 16 },
    ]);
    expect(ast).toEqual([
      { kind: 'link', href: 'https://example.org/a', children: [{ kind: 'text', value: 'site' }] },
      { kind: 'text', value: ' ' },
      { kind: 'link', href: 'https://example.com', children: [{ kind: 'text', value: 'example.com' }] },
      { kind: 'text', value: ' ' },
      { kind: 'link', href: 'mailto:mail@example.com', children: [{ kind: 'text', value: 'mail@example.com' }] },
    ]);
  });

  test('long blockquote is collapsible', () => {
    const text = 'word '.repeat(80);
    const ast = entitiesToAst(text, [{ _: 'messageEntityBlockquote', offset: 0, length: text.length }]);
    expect(ast[0].kind).toBe('quote');
    expect((ast[0] as any).collapsed).toBe(true);
  });

  test('legacy markdown markers parse into the same AST', () => {
    const ast = parseTmdAst('*bold* and `code`');
    expect(ast).toEqual([
      { kind: 'strong', children: [{ kind: 'text', value: 'bold' }] },
      { kind: 'text', value: ' and ' },
      { kind: 'code', children: [{ kind: 'text', value: 'code' }] },
    ]);
  });
});

describe('tmd AST: commonmark', () => {
  test('paragraphs, headings and lists', () => {
    const ast = renderCommonMarkAst('# Title\n\ntext\n\n- a\n- b', { safe: true });
    expect(ast[0]).toEqual({ kind: 'heading', level: 1, children: [{ kind: 'text', value: 'Title' }] });
    expect(ast[1]).toEqual({ kind: 'paragraph', children: [{ kind: 'text', value: 'text' }] });
    expect(ast[2]).toEqual({
      kind: 'list',
      ordered: false,
      items: [[{ kind: 'text', value: 'a' }], [{ kind: 'text', value: 'b' }]],
    });
  });

  test('table becomes a table node with parsed inline cells', () => {
    const ast = renderCommonMarkAst('| h | **b** |\n| - | - |\n| x | y |', { safe: true });
    const table: any = ast.find((n) => n.kind === 'table');
    expect(table).toBeTruthy();
    expect(table.header[0]).toEqual([{ kind: 'text', value: 'h' }]);
    expect(table.header[1]).toEqual([{ kind: 'strong', children: [{ kind: 'text', value: 'b' }] }]);
    expect(table.rows[0][1]).toEqual([{ kind: 'text', value: 'y' }]);
  });

  test('custom emoji entity is expanded in commonmark text', () => {
    const ast = renderCommonMarkAst('hi *x*', {
      safe: true,
      entities: [{ _: 'messageEntityCustomEmoji', offset: 1, length: 1, document_id: '7' }],
    });
    expect(ast[0]).toEqual({
      kind: 'paragraph',
      children: [
        { kind: 'text', value: 'h' },
        { kind: 'customEmoji', docId: '7', alt: 'i' },
        { kind: 'text', value: ' ' },
        { kind: 'emph', children: [{ kind: 'text', value: 'x' }] },
      ],
    });
  });

  test('long entity quote becomes a collapsed quote node around markdown', () => {
    const inner = 'word '.repeat(80);
    const src = 'intro\n\n' + inner;
    const ast = renderCommonMarkAst(src, {
      safe: true,
      entities: [{ _: 'messageEntityBlockquote', offset: 7, length: inner.length }],
    });
    const quote: any = ast.find((n) => n.kind === 'quote');
    expect(quote).toBeTruthy();
    expect(quote.collapsed).toBe(true);
    expect(quote.children[0].kind).toBe('paragraph');
  });

  test('literal blockquote stays non-collapsible', () => {
    const ast: any = renderCommonMarkAst('> quoted', { safe: true });
    expect(ast[0].kind).toBe('quote');
    expect(ast[0].collapsed).toBe(false);
  });
});
