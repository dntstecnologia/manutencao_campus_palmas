import test from 'node:test';
import assert from 'node:assert/strict';
import jpeg from 'jpeg-js';
import { PDFDocument } from 'pdf-lib';
import { hasValidEvidenceStructure } from '../src/evidence-validator.js';

const JPEG = Buffer.from(jpeg.encode({ data: Buffer.from([255, 255, 255, 255]), width: 1, height: 1 }, 90).data);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

test('evidence validator rejects image polyglots with bytes after the structural terminator', async () => {
  assert.equal(await hasValidEvidenceStructure('image/jpeg', Buffer.concat([JPEG, Buffer.from('<script>payload</script>')])), false);
  assert.equal(await hasValidEvidenceStructure('image/jpeg', Buffer.concat([JPEG, Buffer.from('<script>payload</script>'), Buffer.from([0xff, 0xd9])])), false);
  assert.equal(await hasValidEvidenceStructure('image/jpeg', Buffer.concat([JPEG, JPEG])), false);
  assert.equal(await hasValidEvidenceStructure('image/png', Buffer.concat([PNG, Buffer.from('<script>payload</script>')])), false);
});

test('evidence validator rejects PDFs that declare active content', async () => {
  const document = await PDFDocument.create();
  document.addPage([1, 1]);
  const pdf = Buffer.from(await document.save({ useObjectStreams: false }));
  const activePdf = Buffer.concat([pdf.subarray(0, pdf.lastIndexOf(Buffer.from('%%EOF'))), Buffer.from('/JavaScript /Launch\n%%EOF\n')]);
  assert.equal(await hasValidEvidenceStructure('application/pdf', activePdf), false);
  const compressedDocument = await PDFDocument.create();
  compressedDocument.addPage([1, 1]);
  compressedDocument.addJavaScript('acao', 'app.alert("payload")');
  const compressedActivePdf = Buffer.from(await compressedDocument.save({ useObjectStreams: true }));
  assert.equal(await hasValidEvidenceStructure('application/pdf', compressedActivePdf), false);
});

test('evidence validator bounds the number of concurrent workers', async () => {
  const results = await Promise.all(Array.from({ length: 12 }, () => hasValidEvidenceStructure('image/jpeg', JPEG)));
  assert.equal(results.filter(Boolean).length, 10);
  assert.equal(results.filter((result) => !result).length, 2);
});
