import { getSchemaRegistry, SchemaSerializer, SchemaDeserializer } from '../src/schema-setup';

const registry = getSchemaRegistry();

function bytes(name: string, params: Record<string, any>): Buffer {
  const comb = registry.findConstructorByName(name);
  expect(comb).toBeTruthy();
  return new SchemaSerializer(registry).serializeCombinator(comb!, params);
}

function readBoxed(buf: Buffer): any {
  const d = new SchemaDeserializer(buf, registry);
  return d.readBoxedObject();
}

describe('voice document attributes wire format', () => {
  test('documentAttributeAudio carries voice behind flags bit 10 and waveform behind bit 2', () => {
    const waveform = Uint8Array.from([0x1f, 0x0a, 0x55]);
    const flags = (1 << 10) | (1 << 2);
    const buf = bytes('documentAttributeAudio', {
      _: 'documentAttributeAudio',
      flags,
      voice: true,
      duration: 7,
      waveform,
    });
    const boxed = readBoxed(buf);
    expect(boxed.constructorName).toBe('documentAttributeAudio');
    expect(boxed.fields.flags).toBe(flags);
    expect(boxed.fields.voice).toBe(true);
    expect(boxed.fields.duration).toBe(7);
    expect(Buffer.isBuffer(boxed.fields.waveform)).toBe(true);
    expect(Array.from(boxed.fields.waveform as Buffer)).toEqual(Array.from(waveform));
  });

  test('inputMediaUploadedDocument embeds the audio attribute for voice uploads', () => {
    const flags = (1 << 10) | (1 << 2);
    const buf = bytes('inputMediaUploadedDocument', {
      _: 'inputMediaUploadedDocument',
      flags: 0,
      file: { _: 'inputFile', id: 123n, parts: 1, name: 'voice.ogg', md5_checksum: '' },
      mime_type: 'audio/ogg',
      attributes: [{
        _: 'documentAttributeAudio',
        flags,
        voice: true,
        duration: 5,
        waveform: Uint8Array.from([1, 2, 3]),
      }],
    });
    const boxed = readBoxed(buf);
    expect(boxed.constructorName).toBe('inputMediaUploadedDocument');
    expect(boxed.fields.mime_type).toBe('audio/ogg');
    const attr = boxed.fields.attributes[0];
    expect(attr.constructorName).toBe('documentAttributeAudio');
    expect(attr.fields.flags).toBe(flags);
    expect(attr.fields.voice).toBe(true);
    expect(attr.fields.duration).toBe(5);
  });
});
