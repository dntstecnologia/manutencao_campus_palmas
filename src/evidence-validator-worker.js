import { parentPort, workerData } from 'node:worker_threads';
import jpeg from 'jpeg-js';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, ParseSpeeds } from 'pdf-lib';
import { PNG } from 'pngjs';

const MAX_IMAGE_PIXELS = 12_000_000;
const MAX_IMAGE_DIMENSION = 6_000;
const MAX_PDF_PAGES = 200;
const PNG_END = Buffer.from('0000000049454e44ae426082', 'hex');
const FORBIDDEN_PDF_NAMES = new Set(['JavaScript', 'JS', 'Launch', 'URI', 'GoToR', 'SubmitForm', 'ImportData', 'EmbeddedFile', 'EmbeddedFiles', 'Filespec', 'OpenAction', 'AA', 'RichMedia', 'Rendition', 'Sound', 'Movie']);

function hasSafeImageDimensions(width, height) {
  return width > 0 && height > 0 && width <= MAX_IMAGE_DIMENSION && height <= MAX_IMAGE_DIMENSION && width * height <= MAX_IMAGE_PIXELS;
}

function hasExactJpegEnd(data) {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return false;
  let offset = 2;
  let entropy = false;
  while (offset < data.length) {
    if (entropy) {
      const markerOffset = data.indexOf(0xff, offset);
      if (markerOffset < 0 || markerOffset + 1 >= data.length) return false;
      let codeOffset = markerOffset + 1;
      while (data[codeOffset] === 0xff) codeOffset += 1;
      const marker = data[codeOffset];
      if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset = codeOffset + 1;
        continue;
      }
      if (marker === 0xd9) return codeOffset + 1 === data.length;
      offset = markerOffset;
      entropy = false;
      continue;
    }
    if (data[offset] !== 0xff) return false;
    while (data[offset] === 0xff) offset += 1;
    const marker = data[offset++];
    if (marker === 0xd9) return offset === data.length;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > data.length) return false;
    const segmentLength = data.readUInt16BE(offset);
    if (segmentLength < 2 || offset + segmentLength > data.length) return false;
    offset += segmentLength;
    if (marker === 0xda) entropy = true;
  }
  return false;
}

function pdfContainsForbiddenSemantics(pdf) {
  const seen = new Set();
  const inspect = (object) => {
    if (!object || seen.has(object)) return false;
    if (object instanceof PDFName) return FORBIDDEN_PDF_NAMES.has(object.asString().slice(1));
    if (object instanceof PDFRef) return inspect(pdf.context.lookup(object));
    if (typeof object === 'object') seen.add(object);
    if (object instanceof PDFRawStream) return inspect(object.dict);
    if (object instanceof PDFDict) {
      for (const [key, value] of object.entries()) {
        if (inspect(key) || inspect(value)) return true;
      }
      return false;
    }
    if (object instanceof PDFArray) {
      for (let index = 0; index < object.size(); index += 1) {
        if (inspect(object.get(index))) return true;
      }
    }
    return false;
  };
  return pdf.context.enumerateIndirectObjects().some(([, object]) => inspect(object));
}

async function validate() {
  const { contentType } = workerData;
  const data = Buffer.from(workerData.data);
  if (contentType === 'image/jpeg') {
    if (!hasExactJpegEnd(data)) return false;
    const decoded = jpeg.decode(data, {
      tolerantDecoding: false,
      maxResolutionInMP: MAX_IMAGE_PIXELS / 1_000_000,
      maxMemoryUsageInMB: 64,
      formatAsRGBA: false,
      useTArray: true,
    });
    return hasSafeImageDimensions(decoded.width, decoded.height);
  }
  if (contentType === 'image/png') {
    if (data.length < 45 || !data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return false;
    if (data.toString('ascii', 12, 16) !== 'IHDR' || data[28] !== 0 || !data.subarray(-PNG_END.length).equals(PNG_END)) return false;
    const width = data.readUInt32BE(16);
    const height = data.readUInt32BE(20);
    if (!hasSafeImageDimensions(width, height)) return false;
    const decoded = PNG.sync.read(data, { checkCRC: true });
    return decoded.width === width && decoded.height === height;
  }
  if (contentType === 'application/pdf') {
    if (!data.subarray(0, 5).equals(Buffer.from('%PDF-')) || !/%%EOF\s*$/.test(data.toString('latin1'))) return false;
    if (/\/(?:JavaScript|JS|Launch|EmbeddedFile|EmbeddedFiles|Filespec|OpenAction|AA|URI|GoToR|SubmitForm|ImportData|RichMedia|Rendition)\b/.test(data.toString('latin1'))) return false;
    const pdf = await PDFDocument.load(data, {
      ignoreEncryption: false,
      parseSpeed: ParseSpeeds.Fastest,
      throwOnInvalidObject: true,
      updateMetadata: false,
    });
    const pageCount = pdf.getPageCount();
    return pageCount > 0 && pageCount <= MAX_PDF_PAGES && !pdfContainsForbiddenSemantics(pdf);
  }
  return false;
}

try {
  parentPort.postMessage(await validate());
} catch {
  parentPort.postMessage(false);
}
