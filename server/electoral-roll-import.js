const { PDFParse } = require('pdf-parse');

const BRAHMAGIRI_VILLAGE_ID = 'puri-village-409994';
const ODIA_DIGITS = { '୦': '0', '୧': '1', '୨': '2', '୩': '3', '୪': '4', '୫': '5', '୬': '6', '୭': '7', '୮': '8', '୯': '9' };

function tidy(value) {
  return value.replace(/[\t\r\n]+/g, ' ').replace(/ {2,}/g, ' ').trim();
}

function toNumber(value) {
  return Number([...value].map((character) => ODIA_DIGITS[character] || character).join(''));
}

async function extractElectoralRoll(pdfBuffer) {
  const parser = new PDFParse({ data: pdfBuffer });
  try {
    const { text } = await parser.getText();
    const part = text.match(/ଭାଗ ନଂ\s*:\s*(\d+)/);
    if (!/108\s*-\s*ବ୍ରହ୍ମ\s*ଗିରି/.test(text) || !part) {
      throw new Error('This PDF is not a Brahmagiri electoral roll for Assembly Constituency 108.');
    }

    const starts = [...text.matchAll(/^(\d+)\s+([A-Z0-9/]+)$/gm)];
    const entries = [];
    for (const [index, match] of starts.entries()) {
      const block = text.slice(match.index + match[0].length, starts[index + 1]?.index);
      const identity = block.match(/\nନାମ\s*:\s*([\s\S]*?)\nଘର ନଂ\s*:/);
      const identityParts = identity?.[1].match(/^([\s\S]*?)\n([\s\S]*ନାମ)\s*:\s*([\s\S]*)$/);
      const house = block.match(/\nଘର ନଂ\s*:\s*([\s\S]*?)\nବୟସ\s*:/);
      const demographics = block.match(/\nବୟସ\s*:\s*([0-9୦-୯]+)\s+ଲିଙ୍ଗ\s*:\s*([^\n]+)/);
      if (!identityParts || !house || !demographics) continue;
      let name = tidy(identityParts[1]);
      let relationLabel = tidy(identityParts[2]);
      if (name.endsWith('ସ୍ଵ')) {
        name = name.slice(0, -'ସ୍ଵ'.length);
        relationLabel = `ସ୍ଵ${relationLabel}`;
      }
      entries.push({
        serialNumber: Number(match[1]), epicNumber: match[2], name, relationLabel,
        relationName: tidy(identityParts[3]), houseNumber: tidy(house[1]),
        age: toNumber(demographics[1]), gender: tidy(demographics[2]),
      });
    }
    if (!entries.length || new Set(entries.map((entry) => entry.epicNumber)).size !== entries.length) {
      throw new Error('No usable text layer was found in this PDF. This is a scanned roll and requires Odia OCR before it can be imported. Upload the original text-based electoral-roll PDF, or process the scan with an Odia OCR service first.');
    }
    return { entries, partNumber: Number(part[1]) };
  } finally {
    await parser.destroy();
  }
}

module.exports = { BRAHMAGIRI_VILLAGE_ID, extractElectoralRoll };
