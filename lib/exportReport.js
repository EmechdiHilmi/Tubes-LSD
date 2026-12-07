const zlib = require('zlib');
const { SimplePdfDocument } = require('./pdfGenerator');
const { formatRupiah, formatDateShort, getStatusMeta } = require('./format');

// --- CRC32 for OOXML .xlsx ZIP packaging ---
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function createZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const rawBuf = Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content, 'utf8');
    const compressed = zlib.deflateRawSync(rawBuf);
    const crc = crc32(rawBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(0, 4);
  endRecord.writeUInt16LE(0, 6);
  endRecord.writeUInt16LE(entries.length, 8);
  endRecord.writeUInt16LE(entries.length, 10);
  endRecord.writeUInt32LE(centralDir.length, 12);
  endRecord.writeUInt32LE(offset, 16);
  endRecord.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, endRecord]);
}

function xmlEscape(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function colLetter(idx) {
  let s = '';
  let n = idx + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function buildSheetXml(rows) {
  const rowXml = rows
    .map((cells, rIdx) => {
      const rNum = rIdx + 1;
      const cellXml = cells
        .map((cell, cIdx) => {
          const ref = `${colLetter(cIdx)}${rNum}`;
          if (typeof cell === 'number' && Number.isFinite(cell)) {
            const styleAttr = rIdx === 0 ? ' s="1"' : '';
            return `<c r="${ref}"${styleAttr}><v>${cell}</v></c>`;
          }
          const styleAttr = rIdx === 0 ? ' s="1"' : '';
          return `<c r="${ref}" t="inlineStr"${styleAttr}><is><t>${xmlEscape(cell)}</t></is></c>`;
        })
        .join('');
      return `<row r="${rNum}">${cellXml}</row>`;
    })
    .join('');

  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<sheetData>${rowXml}</sheetData>` +
    '</worksheet>'
  );
}

function buildLaporanExcel(laporan) {
  const sheet1Rows = [
    ['Laporan Serapan Anggaran DanaOrmawa', `Periode: ${laporan.periodeLabel}`],
    ['Ringkasan', 'Nilai'],
    ['Total Diajukan (Rp)', laporan.summary.totalDiajukan],
    ['Total Disetujui (Rp)', laporan.summary.totalDisetujui],
    ['Realisasi Nota Terverifikasi (Rp)', laporan.summary.totalRealisasiNota],
    ['Proposal Disetujui', `${laporan.summary.proposalDisetujuiCount} dari ${laporan.summary.totalProposalCount}`],
    [],
    ['Organisasi', 'Jumlah Proposal', 'Total Diajukan (Rp)', 'Total Disetujui (Rp)', 'Realisasi Nota (Rp)', 'Serapan (%)'],
    ...laporan.byOrmawa.map((row) => [
      row.singkatan,
      row.jumlahProposal,
      row.totalDiajukan,
      row.totalDisetujui,
      row.totalRealisasi,
      `${row.persenSerapan}%`,
    ]),
    [
      'Total',
      laporan.summary.totalProposalCount,
      laporan.summary.totalDiajukan,
      laporan.summary.totalDisetujui,
      laporan.summary.totalRealisasiNota,
      `${laporan.summary.persenSerapan}%`,
    ],
  ];

  const sheet2Rows = [
    ['Tanggal', 'Kegiatan', 'Organisasi', 'Status', 'Diajukan (Rp)', 'Disetujui (Rp)', 'Realisasi Nota (Rp)'],
    ...laporan.riwayat.map((item) => [
      formatDateShort(item.tanggal),
      `${item.kode} ${item.nama_kegiatan}`,
      item.ormawa_singkatan,
      getStatusMeta(item.status).label,
      item.total_diajukan,
      item.total_disetujui,
      item.realisasi_nota,
    ]),
  ];

  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '</Types>';

  const rootRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';

  const workbook =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets>' +
    '<sheet name="Ringkasan per Ormawa" sheetId="1" r:id="rId1"/>' +
    '<sheet name="Riwayat Persetujuan" sheetId="2" r:id="rId2"/>' +
    '</sheets>' +
    '</workbook>';

  const workbookRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>' +
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '</Relationships>';

  const styles =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
    '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0"/></cellXfs>' +
    '</styleSheet>';

  return createZipBuffer([
    { name: '[Content_Types].xml', content: contentTypes },
    { name: '_rels/.rels', content: rootRels },
    { name: 'xl/workbook.xml', content: workbook },
    { name: 'xl/_rels/workbook.xml.rels', content: workbookRels },
    { name: 'xl/styles.xml', content: styles },
    { name: 'xl/worksheets/sheet1.xml', content: buildSheetXml(sheet1Rows) },
    { name: 'xl/worksheets/sheet2.xml', content: buildSheetXml(sheet2Rows) },
  ]);
}

function buildLaporanPdf(laporan) {
  const doc = new SimplePdfDocument();
  doc.rectFill(0, 0, doc.width, 74, [0.122, 0.106, 0.302]);
  doc.text(36, 32, 'DanaOrmawa - Laporan Serapan Anggaran', { size: 15, bold: true, color: [1, 1, 1] });
  doc.text(36, 52, `Periode: ${laporan.periodeLabel}  |  Dicetak: ${formatDateShort(new Date())}`, {
    size: 9.5,
    color: [0.88, 0.91, 1],
  });

  let y = 98;
  doc.rectFill(36, y, 523, 52, [0.96, 0.96, 0.99]);
  doc.text(48, y + 18, 'Total Diajukan', { size: 8.5, color: [0.33, 0.35, 0.48] });
  doc.text(48, y + 36, formatRupiah(laporan.summary.totalDiajukan), { size: 11, bold: true });

  doc.text(195, y + 18, 'Total Disetujui', { size: 8.5, color: [0.33, 0.35, 0.48] });
  doc.text(195, y + 36, formatRupiah(laporan.summary.totalDisetujui), { size: 11, bold: true });

  doc.text(340, y + 18, 'Realisasi Nota', { size: 8.5, color: [0.33, 0.35, 0.48] });
  doc.text(340, y + 36, formatRupiah(laporan.summary.totalRealisasiNota), { size: 11, bold: true });

  doc.text(470, y + 18, 'Disetujui', { size: 8.5, color: [0.33, 0.35, 0.48] });
  doc.text(470, y + 36, `${laporan.summary.proposalDisetujuiCount} dari ${laporan.summary.totalProposalCount}`, {
    size: 11,
    bold: true,
  });

  y += 74;
  doc.text(36, y, 'Rincian per Ormawa', { size: 12, bold: true });
  y += 12;
  doc.rectFill(36, y, 523, 22, [0.94, 0.95, 0.98]);
  doc.text(44, y + 14, 'Organisasi', { size: 8.5, bold: true });
  doc.text(145, y + 14, 'Proposal', { size: 8.5, bold: true });
  doc.text(205, y + 14, 'Total Diajukan', { size: 8.5, bold: true });
  doc.text(315, y + 14, 'Total Disetujui', { size: 8.5, bold: true });
  doc.text(425, y + 14, 'Realisasi Nota', { size: 8.5, bold: true });
  doc.text(520, y + 14, 'Serapan', { size: 8.5, bold: true });
  y += 22;

  for (const row of laporan.byOrmawa) {
    doc.line(36, y, 559, y);
    doc.text(44, y + 14, row.singkatan, { size: 8.5 });
    doc.text(155, y + 14, String(row.jumlahProposal), { size: 8.5 });
    doc.text(205, y + 14, formatRupiah(row.totalDiajukan), { size: 8.5 });
    doc.text(315, y + 14, formatRupiah(row.totalDisetujui), { size: 8.5 });
    doc.text(425, y + 14, formatRupiah(row.totalRealisasi), { size: 8.5 });
    doc.text(522, y + 14, `${row.persenSerapan}%`, { size: 8.5 });
    y += 21;
  }
  doc.line(36, y, 559, y);
  doc.rectFill(36, y, 523, 22, [0.97, 0.97, 1]);
  doc.text(44, y + 14, 'Total', { size: 8.5, bold: true });
  doc.text(155, y + 14, String(laporan.summary.totalProposalCount), { size: 8.5, bold: true });
  doc.text(205, y + 14, formatRupiah(laporan.summary.totalDiajukan), { size: 8.5, bold: true });
  doc.text(315, y + 14, formatRupiah(laporan.summary.totalDisetujui), { size: 8.5, bold: true });
  doc.text(425, y + 14, formatRupiah(laporan.summary.totalRealisasiNota), { size: 8.5, bold: true });
  doc.text(522, y + 14, `${laporan.summary.persenSerapan}%`, { size: 8.5, bold: true });

  y += 42;
  doc.text(36, y, 'Riwayat Persetujuan', { size: 12, bold: true });
  y += 12;

  const drawHistoryHeader = () => {
    doc.rectFill(36, y, 523, 22, [0.94, 0.95, 0.98]);
    doc.text(44, y + 14, 'Tanggal', { size: 8.5, bold: true });
    doc.text(120, y + 14, 'Kegiatan', { size: 8.5, bold: true });
    doc.text(255, y + 14, 'Ormawa', { size: 8.5, bold: true });
    doc.text(335, y + 14, 'Diajukan', { size: 8.5, bold: true });
    doc.text(420, y + 14, 'Disetujui', { size: 8.5, bold: true });
    doc.text(495, y + 14, 'Nota', { size: 8.5, bold: true });
    y += 22;
  };
  drawHistoryHeader();

  for (const item of laporan.riwayat) {
    if (y > 780) {
      doc.addPage();
      y = 48;
      drawHistoryHeader();
    }
    doc.line(36, y, 559, y);
    doc.text(44, y + 14, formatDateShort(item.tanggal), { size: 8 });
    doc.text(120, y + 14, `${item.kode}`.slice(0, 24), { size: 8 });
    doc.text(255, y + 14, item.ormawa_singkatan, { size: 8 });
    doc.text(335, y + 14, formatRupiah(item.total_diajukan), { size: 8 });
    doc.text(420, y + 14, formatRupiah(item.total_disetujui), { size: 8 });
    doc.text(495, y + 14, formatRupiah(item.realisasi_nota), { size: 8 });
    y += 21;
  }
  doc.line(36, y, 559, y);

  return doc.build();
}

module.exports = {
  buildLaporanExcel,
  buildLaporanPdf,
};
