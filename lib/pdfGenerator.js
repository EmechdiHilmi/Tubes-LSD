/**
 * Minimal pure-Node PDF 1.4 generator supporting Helvetica / Helvetica-Bold,
 * lines, rectangles, and automatic pagination.
 */

function escapePdfText(str) {
  return String(str || '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

class SimplePdfDocument {
  constructor({ width = 595.28, height = 841.89 } = {}) {
    this.width = width;
    this.height = height;
    this.pages = [];
    this.currentOps = [];
    this.addPage();
  }

  addPage() {
    this.currentOps = [];
    this.pages.push(this.currentOps);
  }

  text(x, yTop, str, { size = 10, bold = false, color = [0.11, 0.11, 0.23] } = {}) {
    const yPdf = this.height - yTop;
    const font = bold ? 'F2' : 'F1';
    this.currentOps.push(
      `BT /${font} ${size} Tf ${color[0].toFixed(3)} ${color[1].toFixed(3)} ${color[2].toFixed(3)} rg ` +
      `1 0 0 1 ${x.toFixed(2)} ${yPdf.toFixed(2)} Tm (${escapePdfText(str)}) Tj ET`
    );
  }

  rectFill(x, yTop, w, h, rgb) {
    const yPdf = this.height - yTop - h;
    this.currentOps.push(
      `q ${rgb[0].toFixed(3)} ${rgb[1].toFixed(3)} ${rgb[2].toFixed(3)} rg ` +
      `${x.toFixed(2)} ${yPdf.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f Q`
    );
  }

  line(x1, yTop1, x2, yTop2, rgb = [0.88, 0.89, 0.94], lineWidth = 0.75) {
    const y1 = this.height - yTop1;
    const y2 = this.height - yTop2;
    this.currentOps.push(
      `q ${lineWidth.toFixed(2)} w ${rgb[0].toFixed(3)} ${rgb[1].toFixed(3)} ${rgb[2].toFixed(3)} RG ` +
      `${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S Q`
    );
  }

  build() {
    const objects = [];
    const addObj = (body) => {
      objects.push(body);
      return objects.length;
    };

    const fontRegularId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
    const fontBoldId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
    const pagesId = addObj(''); // placeholder
    const pageIds = [];

    for (const ops of this.pages) {
      const streamData = ops.join('\n');
      const contentId = addObj(
        `<< /Length ${Buffer.byteLength(streamData, 'latin1')} >>\nstream\n${streamData}\nendstream`
      );
      const pageId = addObj(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${this.width} ${this.height}] ` +
        `/Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> ` +
        `/Contents ${contentId} 0 R >>`
      );
      pageIds.push(pageId);
    }

    const kids = pageIds.map((id) => `${id} 0 R`).join(' ');
    objects[pagesId - 1] = `<< /Type /Pages /Kids [${kids}] /Count ${pageIds.length} >>`;
    const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);

    let pdf = '%PDF-1.4\n';
    const offsets = [0];
    for (let i = 0; i < objects.length; i++) {
      offsets.push(Buffer.byteLength(pdf, 'latin1'));
      pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
    }
    const xrefPos = Buffer.byteLength(pdf, 'latin1');
    pdf += `xref\n0 ${objects.length + 1}\n`;
    pdf += '0000000000 65535 f \n';
    for (let i = 1; i < offsets.length; i++) {
      pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
    return Buffer.from(pdf, 'latin1');
  }
}

function buildSampleProposalPdf(proposal, ormawaName, rabItems) {
  const doc = new SimplePdfDocument();
  doc.rectFill(0, 0, doc.width, 76, [0.122, 0.106, 0.302]);
  doc.text(40, 34, 'DanaOrmawa - Dokumen Proposal Kegiatan', { size: 16, bold: true, color: [1, 1, 1] });
  doc.text(40, 56, `Organisasi Mahasiswa: ${ormawaName}`, { size: 10, color: [0.88, 0.91, 1] });

  let y = 108;
  doc.text(40, y, `${proposal.kode} - ${proposal.nama_kegiatan}`, { size: 15, bold: true });
  y += 24;
  doc.text(40, y, `Tanggal Pelaksanaan : ${proposal.tanggal_pelaksanaan}`, { size: 10 });
  y += 16;
  doc.text(40, y, `Tanggal Pengajuan   : ${proposal.tanggal_pengajuan}`, { size: 10 });
  y += 16;
  doc.text(40, y, `Periode             : ${proposal.periode}`, { size: 10 });
  y += 28;

  doc.text(40, y, 'Ringkasan Rencana Anggaran Biaya (RAB)', { size: 12, bold: true });
  y += 14;
  doc.rectFill(40, y, 515, 24, [0.95, 0.96, 0.99]);
  doc.text(48, y + 16, 'Komponen', { size: 9, bold: true });
  doc.text(200, y + 16, 'Keterangan', { size: 9, bold: true });
  doc.text(430, y + 16, 'Biaya Diajukan', { size: 9, bold: true });
  y += 24;

  for (const item of rabItems) {
    doc.line(40, y, 555, y);
    doc.text(48, y + 16, String(item.komponen).slice(0, 28), { size: 9 });
    doc.text(200, y + 16, String(item.keterangan).slice(0, 38), { size: 9 });
    doc.text(430, y + 16, `Rp. ${Number(item.biaya_diajukan).toLocaleString('id-ID')}`, { size: 9 });
    y += 24;
  }
  doc.line(40, y, 555, y);
  y += 20;
  doc.text(
    330,
    y,
    `Total Diajukan: Rp. ${Number(proposal.total_diajukan).toLocaleString('id-ID')}`,
    { size: 11, bold: true, color: [0.263, 0.220, 0.792] }
  );

  y += 40;
  doc.text(40, y, 'Dokumen ini merupakan lampiran resmi proposal anggaran yang diunggah melalui DanaOrmawa.', {
    size: 9,
    color: [0.33, 0.35, 0.48],
  });

  return doc.build();
}

function buildSampleNotaPdf(nota, proposal, ormawaName) {
  const doc = new SimplePdfDocument();
  doc.rectFill(0, 0, doc.width, 76, [0.122, 0.106, 0.302]);
  doc.text(40, 34, 'DanaOrmawa - Nota Belanja Kegiatan', { size: 16, bold: true, color: [1, 1, 1] });
  doc.text(40, 56, `Organisasi Mahasiswa: ${ormawaName}`, { size: 10, color: [0.88, 0.91, 1] });

  let y = 108;
  const kode = proposal ? proposal.kode : '-';
  const kegiatan = proposal ? proposal.nama_kegiatan : '-';
  doc.text(40, y, `${kode} - ${kegiatan}`, { size: 15, bold: true });
  y += 28;
  doc.text(40, y, `Komponen Belanja : ${nota.komponen || '-'}`, { size: 11 });
  y += 18;
  doc.text(40, y, `Tanggal Unggah   : ${String(nota.uploaded_at || '').slice(0, 10)}`, { size: 10 });
  y += 30;
  doc.text(40, y, `Nominal Nota: Rp. ${Number(nota.nominal_nota || 0).toLocaleString('id-ID')}`, {
    size: 13,
    bold: true,
    color: [0.263, 0.220, 0.792],
  });
  y += 40;
  doc.text(40, y, 'Dokumen ini adalah contoh nota belanja yang dibangkitkan otomatis dari data awal DanaOrmawa.', {
    size: 9,
    color: [0.33, 0.35, 0.48],
  });
  return doc.build();
}

module.exports = { SimplePdfDocument, buildSampleProposalPdf, buildSampleNotaPdf };
