(function () {
  function showToast(message, isError) {
    const toast = document.getElementById('appToast');
    if (!toast) return;
    toast.textContent = message;
    toast.className = 'toast show' + (isError ? ' error' : '');
    clearTimeout(window.__toastTimer);
    window.__toastTimer = setTimeout(() => {
      toast.classList.remove('show');
    }, 3600);
  }

  function formatRupiah(val) {
    const num = Number(val) || 0;
    return 'Rp. ' + Math.round(num).toLocaleString('id-ID');
  }

  function parseCurrency(str) {
    const digits = String(str || '').replace(/[^\d]/g, '');
    return digits ? Number(digits) : 0;
  }

  // Notification dropdown toggle
  const notifBtn = document.getElementById('notifToggleBtn');
  const notifDropdown = document.getElementById('notifDropdown');
  if (notifBtn && notifDropdown) {
    notifBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      notifDropdown.classList.toggle('open');
    });

    document.addEventListener('click', (e) => {
      if (!notifDropdown.contains(e.target) && e.target !== notifBtn) {
        notifDropdown.classList.remove('open');
      }
    });

    const notifBase = notifDropdown.getAttribute('data-notif-base') || '/wakil-dekan/notifications';
    const markAllBtn = document.getElementById('markAllReadBtn');
    if (markAllBtn) {
      markAllBtn.addEventListener('click', async () => {
        await fetch(`${notifBase}/read-all`, { method: 'POST' });
        document.querySelectorAll('.notif-item.unread').forEach((el) => el.classList.remove('unread'));
        const badge = document.getElementById('notifBadge');
        if (badge) badge.style.display = 'none';
      });
    }

    document.querySelectorAll('.notif-item[data-notif-id]').forEach((item) => {
      item.addEventListener('click', async () => {
        const id = item.getAttribute('data-notif-id');
        if (id) {
          await fetch(`${notifBase}/${id}/read`, { method: 'POST' });
        }
      });
    });
  }

  // PDF Preview Modal
  const pdfModal = document.getElementById('pdfPreviewModal');
  const pdfFrame = document.getElementById('pdfPreviewFrame');
  const pdfTitle = document.getElementById('pdfPreviewTitle');
  const pdfDownloadLink = document.getElementById('pdfDownloadLink');

  const imgFrame = document.getElementById('imgPreviewFrame');
  document.querySelectorAll('[data-pdf-url]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const url = btn.getAttribute('data-pdf-url');
      const name = btn.getAttribute('data-pdf-name') || 'Dokumen';
      if (pdfModal && pdfFrame) {
        const isImage = /\.(jpe?g|png|webp)$/i.test(url);
        pdfTitle.textContent = name;
        if (pdfDownloadLink) pdfDownloadLink.href = url;
        if (imgFrame) {
          imgFrame.style.display = isImage ? 'block' : 'none';
          imgFrame.src = isImage ? url : '';
        }
        pdfFrame.style.display = isImage ? 'none' : 'block';
        pdfFrame.src = isImage ? '' : url;
        pdfModal.classList.add('open');
      }
    });
  });

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const modal = btn.closest('.modal-backdrop');
      if (modal) modal.classList.remove('open');
      if (modal === pdfModal && pdfFrame) pdfFrame.src = '';
    });
  });


  // ---------- Input nominal dengan pemisah ribuan (1500000 -> 1.500.000) ----------
  function formatThousands(digits) {
    return digits ? Number(digits).toLocaleString('id-ID') : '';
  }

  function attachCurrencyInput(input) {
    if (!input || input.dataset.currencyBound) return;
    input.dataset.currencyBound = '1';
    const prefix = input.getAttribute('data-currency-prefix') || '';
    const apply = () => {
      const raw = input.value;
      const caretFromEnd = raw.length - (input.selectionStart || 0);
      const digits = raw.replace(/[^\d]/g, '').replace(/^0+(?=\d)/, '');
      const formatted = digits ? prefix + formatThousands(digits) : '';
      input.value = formatted;
      const pos = Math.max(0, formatted.length - caretFromEnd);
      try { input.setSelectionRange(pos, pos); } catch (e) { /* tipe input tidak mendukung */ }
    };
    input.addEventListener('input', apply);
    if (input.value) apply();
  }

  function bindCurrencyInputs(root) {
    (root || document).querySelectorAll('input[data-currency]').forEach(attachCurrencyInput);
  }
  window.bindCurrencyInputs = bindCurrencyInputs;
  bindCurrencyInputs(document);

  // ---------- Form Proposal Ormawa: tambah/hapus baris RAB, total, dokumen ----------
  const proposalForm = document.getElementById('proposalForm');
  if (proposalForm) {
    const tbody = document.getElementById('rabTableBody');
    const totalEl = document.getElementById('ormawaTotalRabDisplay');
    const fileInput = document.getElementById('dokumen_pdf');
    const fileLabel = document.getElementById('proposalFileLabel');
    const submitField = document.getElementById('submitActionField');
    let hasExistingDoc = proposalForm.getAttribute('data-has-doc') === 'true';
    const removeDocField = document.getElementById('hapusDokumenPdf');
    const existingDocBox = document.getElementById('existingProposalFile');
    const removeDocButton = document.getElementById('btnRemoveProposalFile');
    const clearSelectedFileButton = document.getElementById('btnClearSelectedProposalFile');
    const defaultFileLabel = fileLabel ? fileLabel.textContent.trim() : '';

    function recalcRab() {
      let total = 0;
      tbody.querySelectorAll('.rab-cost-input').forEach((inp) => { total += parseCurrency(inp.value); });
      if (totalEl) totalEl.textContent = 'Total RAB : ' + formatRupiah(total);
    }

    function bindRow(row) {
      bindCurrencyInputs(row);
      const cost = row.querySelector('.rab-cost-input');
      if (cost) cost.addEventListener('input', recalcRab);
      const rm = row.querySelector('.btn-remove-rab');
      if (rm) {
        rm.addEventListener('click', () => {
          if (tbody.querySelectorAll('.rab-row').length <= 1) {
            row.querySelectorAll('input').forEach((i) => { i.value = ''; });
          } else {
            row.remove();
          }
          recalcRab();
        });
      }
    }

    tbody.querySelectorAll('.rab-row').forEach(bindRow);
    document.getElementById('btnAddRabRow').addEventListener('click', () => {
      const first = tbody.querySelector('.rab-row');
      const row = first.cloneNode(true);
      row.querySelectorAll('input').forEach((i) => { i.value = ''; delete i.dataset.currencyBound; });
      tbody.appendChild(row);
      bindRow(row);
      row.querySelector('input').focus();
    });

    if (fileInput && fileLabel) {
      fileInput.addEventListener('change', () => {
        if (fileInput.files && fileInput.files[0]) {
          fileLabel.textContent = fileInput.files[0].name;
          if (clearSelectedFileButton) clearSelectedFileButton.style.display = 'inline-flex';
          if (removeDocField) removeDocField.value = '0';
        }
      });
    }
    if (clearSelectedFileButton) {
      clearSelectedFileButton.addEventListener('click', () => {
        if (fileInput) fileInput.value = '';
        clearSelectedFileButton.style.display = 'none';
        if (fileLabel) fileLabel.textContent = defaultFileLabel;
      });
    }
    if (removeDocButton) {
      removeDocButton.addEventListener('click', () => {
        if (fileInput) fileInput.value = '';
        if (clearSelectedFileButton) clearSelectedFileButton.style.display = 'none';
        if (removeDocField) removeDocField.value = '1';
        hasExistingDoc = false;
        if (existingDocBox) existingDocBox.remove();
        if (fileLabel) fileLabel.textContent = 'Dokumen proposal dihapus. Unggah file baru jika ingin mengajukan.';
      });
    }

    proposalForm.addEventListener('submit', (e) => {
      const isSubmit = submitField && submitField.value === 'submit';
      if (isSubmit) {
        const hasNewFile = fileInput && fileInput.files && fileInput.files.length > 0;
        if (!hasNewFile && !hasExistingDoc) {
          e.preventDefault();
          showToast('Dokumen proposal anggaran (PDF) wajib diunggah sebelum mengajukan proposal.', true);
          const dz = document.getElementById('proposalDropzone');
          if (dz) { dz.classList.add('upload-dropzone-error'); dz.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
        }
      }
    });
    recalcRab();
  }

  // ---------- Modal Unggah Nota (Ormawa) ----------
  const notaModal = document.getElementById('uploadNotaModal');
  if (notaModal) {
    const notaForm = document.getElementById('uploadNotaForm');
    const rowsBox = document.getElementById('notaRowsContainer');
    const subtitle = document.getElementById('notaModalSubtitle');
    let approvedItems = [];

    function optionsHtml() {
      const opts = approvedItems.map((it) =>
        `<option value="${it.komponen.replace(/"/g, '&quot;')}" data-nominal="${Number(it.nominal) || 0}">${it.komponen}</option>`
      );
      return '<option value="">— Pilih komponen yang disetujui —</option>' + opts.join('');
    }

    function buildRow() {
      const row = document.createElement('div');
      row.className = 'nota-upload-row';
      row.innerHTML =
        '<div class="form-group"><label>Komponen Biaya (disetujui)</label>' +
        '<select name="nota_komponen" class="filter-select nota-komponen-select" style="width:100%; height:38px;" required>' + optionsHtml() + '</select></div>' +
        '<div class="form-group"><label>Nominal Nota (Rp)</label>' +
        '<input type="text" name="nota_nominal" class="rab-input nota-nominal-input" inputmode="numeric" data-currency placeholder="Pilih komponen dulu" required />' +
        '<small class="nota-approved-hint"></small></div>' +
        '<div class="form-group"><label>File Nota (PDF/JPG/PNG)</label>' +
        '<input type="file" name="nota_files" accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png" required /></div>' +
        '<button type="button" class="btn btn-danger-outline btn-sm btn-remove-nota" title="Hapus baris ini">Hapus</button>';
      bindCurrencyInputs(row);

      // Pilih komponen -> kolom nominal sebelahnya terisi otomatis dengan nominal yang disetujui.
      // Nilainya tetap bisa diedit (mis. nominal di nota asli berbeda); jika sudah diedit manual,
      // ganti komponen tidak menimpa angka yang diketik pengguna.
      const selectEl = row.querySelector('.nota-komponen-select');
      const nominalEl = row.querySelector('.nota-nominal-input');
      const hintEl = row.querySelector('.nota-approved-hint');
      nominalEl.addEventListener('input', () => { nominalEl.dataset.touched = '1'; });
      selectEl.addEventListener('change', () => {
        const opt = selectEl.options[selectEl.selectedIndex];
        const approved = opt && opt.dataset.nominal ? Number(opt.dataset.nominal) : 0;
        if (!approved) {
          hintEl.textContent = '';
          return;
        }
        hintEl.textContent = 'Disetujui: ' + formatRupiah(approved);
        if (!nominalEl.dataset.touched || !nominalEl.value) {
          nominalEl.value = formatThousands(String(approved));
          delete nominalEl.dataset.touched;
        }
      });

      row.querySelector('.btn-remove-nota').addEventListener('click', () => {
        row.remove();
        refreshRemoveButtons();
      });
      return row;
    }

    function refreshRemoveButtons() {
      const rows = rowsBox.querySelectorAll('.nota-upload-row');
      rows.forEach((r) => {
        const btn = r.querySelector('.btn-remove-nota');
        if (btn) btn.style.visibility = rows.length > 1 ? 'visible' : 'hidden';
      });
    }

    function openNotaModal(btn) {
      const pid = btn.getAttribute('data-proposal-id');
      try { approvedItems = JSON.parse(btn.getAttribute('data-approved') || '[]'); } catch (e) { approvedItems = []; }
      notaForm.action = `/ormawa/laporan/${pid}/nota`;
      subtitle.textContent = `${btn.getAttribute('data-proposal-title') || ''} — Anggaran disetujui ${btn.getAttribute('data-budget') || ''}`;
      rowsBox.innerHTML = '';
      rowsBox.appendChild(buildRow());
      refreshRemoveButtons();
      notaModal.classList.add('open');
    }

    document.querySelectorAll('.btn-open-nota-modal').forEach((btn) => {
      btn.addEventListener('click', () => openNotaModal(btn));
    });

    document.getElementById('btnAddNotaRow').addEventListener('click', () => {
      rowsBox.appendChild(buildRow());
      refreshRemoveButtons();
    });

    notaForm.addEventListener('submit', (e) => {
      if (approvedItems.length === 0) {
        e.preventDefault();
        showToast('Tidak ada komponen biaya yang disetujui untuk proposal ini.', true);
      }
    });

    if (window.__autoOpenNotaProposalId) {
      const target = document.querySelector(`.btn-open-nota-modal[data-proposal-id="${window.__autoOpenNotaProposalId}"]`);
      if (target) openNotaModal(target);
    }
  }

  // ---------- Rekomendasi Staff Keuangan: pilih Tolak -> nominal otomatis 0 ----------
  document.querySelectorAll('.staff-rek-row').forEach((row) => {
    const diajukan = Number(row.getAttribute('data-biaya-diajukan')) || 0;
    const selectEl = row.querySelector('.staff-rek-select');
    const nominalEl = row.querySelector('.staff-rek-nominal');
    if (!selectEl || !nominalEl || selectEl.disabled) return;

    selectEl.addEventListener('change', () => {
      if (selectEl.value === 'tolak') {
        nominalEl.value = '0';
        nominalEl.readOnly = true;
      } else if (selectEl.value === 'setuju') {
        nominalEl.readOnly = false;
        nominalEl.value = nominalEl.hasAttribute('data-currency') ? formatThousands(String(diajukan)) : String(diajukan);
      } else {
        nominalEl.readOnly = false;
        if (parseCurrency(nominalEl.value) === 0 && diajukan > 0) {
          nominalEl.value = nominalEl.hasAttribute('data-currency') ? formatThousands(String(diajukan)) : String(diajukan);
        }
      }
    });
  });

  // Validasi RAB interactive form
  const validasiForm = document.getElementById('validasiRabForm');
  if (validasiForm) {
    const isEditable = validasiForm.getAttribute('data-editable') === 'true';
    const proposalId = validasiForm.getAttribute('data-proposal-id');
    const totalApprovedEl = document.getElementById('totalDisetujuiDisplay');
    const draftStatusEl = document.getElementById('draftStatusDisplay');
    const saveDraftBtn = document.getElementById('btnSimpanDraft');
    const finalizeBtn = document.getElementById('btnFinalkan');
    const confirmModal = document.getElementById('confirmFinalizeModal');
    const confirmSummaryEl = document.getElementById('confirmFinalizeSummary');
    const confirmSubmitBtn = document.getElementById('confirmFinalizeSubmit');

    function recalculateTotals() {
      let total = 0;
      validasiForm.querySelectorAll('tr[data-item-id]').forEach((row) => {
        const decision = row.getAttribute('data-decision') || 'pending';
        const nominalInput = row.querySelector('.nominal-input');
        if (decision === 'setuju' || decision === 'setuju_sebagian') {
          total += parseCurrency(nominalInput.value);
        }
      });
      if (totalApprovedEl) {
        totalApprovedEl.textContent = 'Total Disetujui : ' + formatRupiah(total);
      }
      return total;
    }

    function applyRowDecision(row, choice) {
      const diajukan = Number(row.getAttribute('data-biaya-diajukan')) || 0;
      const nominalInput = row.querySelector('.nominal-input');
      row.setAttribute('data-decision', choice);

      row.querySelectorAll('.decision-btn').forEach((b) => {
        b.classList.toggle('active', b.getAttribute('data-choice') === choice);
      });

      if (choice === 'setuju') {
        nominalInput.value = formatRupiah(diajukan);
        nominalInput.readOnly = true;
      } else if (choice === 'tolak') {
        nominalInput.value = formatRupiah(0);
        nominalInput.readOnly = true;
      } else if (choice === 'setuju_sebagian') {
        const current = parseCurrency(nominalInput.value);
        if (current === 0 || current >= diajukan) {
          nominalInput.value = formatRupiah(Math.round(diajukan * 0.6));
        }
        nominalInput.readOnly = !isEditable;
        if (isEditable) nominalInput.focus();
      }
      recalculateTotals();
    }

    if (isEditable) {
      validasiForm.querySelectorAll('tr[data-item-id]').forEach((row) => {
        row.querySelectorAll('.decision-btn').forEach((btn) => {
          btn.addEventListener('click', () => {
            applyRowDecision(row, btn.getAttribute('data-choice'));
          });
        });

        const nominalInput = row.querySelector('.nominal-input');
        nominalInput.addEventListener('input', () => {
          const val = parseCurrency(nominalInput.value);
          nominalInput.dataset.raw = String(val);
          nominalInput.value = val ? 'Rp. ' + val.toLocaleString('id-ID') : '';
          recalculateTotals();
        });
        nominalInput.addEventListener('blur', () => {
          const val = parseCurrency(nominalInput.value);
          nominalInput.value = formatRupiah(val);
          recalculateTotals();
        });
      });
    }

    function collectPayload() {
      const items = [];
      validasiForm.querySelectorAll('tr[data-item-id]').forEach((row) => {
        const id = Number(row.getAttribute('data-item-id'));
        const keputusan = row.getAttribute('data-decision') || 'pending';
        const nominalInput = row.querySelector('.nominal-input');
        const noteInput = row.querySelector('.note-input');
        items.push({
          id,
          keputusan,
          nominal_disetujui: parseCurrency(nominalInput.value),
          catatan_wd: noteInput ? noteInput.value.trim() : '',
        });
      });
      return items;
    }

    function validateBeforeFinalize(items) {
      for (const row of validasiForm.querySelectorAll('tr[data-item-id]')) {
        const id = Number(row.getAttribute('data-item-id'));
        const name = row.getAttribute('data-komponen');
        const diajukan = Number(row.getAttribute('data-biaya-diajukan')) || 0;
        const item = items.find((i) => i.id === id);
        if (!item || item.keputusan === 'pending') {
          return `Silakan pilih keputusan untuk komponen "${name}".`;
        }
        if (item.keputusan === 'setuju_sebagian') {
          if (item.nominal_disetujui <= 0 || item.nominal_disetujui >= diajukan) {
            return `Nominal disetujui untuk "${name}" harus di antara Rp. 1 dan ${formatRupiah(diajukan - 1)}.`;
          }
          if (!item.catatan_wd) {
            return `Tambahkan catatan alasan persetujuan sebagian untuk "${name}".`;
          }
        }
        if (item.keputusan === 'tolak' && !item.catatan_wd) {
          return `Tambahkan catatan alasan penolakan untuk "${name}".`;
        }
      }
      return null;
    }

    if (saveDraftBtn) {
      saveDraftBtn.addEventListener('click', async () => {
        saveDraftBtn.disabled = true;
        try {
          const resp = await fetch(`/wakil-dekan/proposals/${proposalId}/draft`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Accept': 'application/json',
            },
            body: JSON.stringify({ items: collectPayload() }),
          });
          const data = await resp.json();
          if (!resp.ok || !data.ok) {
            showToast(data.message || 'Gagal menyimpan draft.', true);
            return;
          }
          if (draftStatusEl && data.formattedDraftTime) {
            draftStatusEl.textContent = 'Draft tersimpan ' + data.formattedDraftTime;
          }
          const chip = document.getElementById('proposalStatusChip');
          if (chip) {
            chip.className = 'chip chip-info';
            chip.textContent = 'Draft keputusan';
          }
          showToast('Draft keputusan berhasil disimpan.');
        } catch (err) {
          showToast('Terjadi kesalahan jaringan saat menyimpan draft.', true);
        } finally {
          saveDraftBtn.disabled = false;
        }
      });
    }

    if (finalizeBtn && confirmModal) {
      finalizeBtn.addEventListener('click', () => {
        const items = collectPayload();
        const errorMsg = validateBeforeFinalize(items);
        if (errorMsg) {
          showToast(errorMsg, true);
          return;
        }
        const total = recalculateTotals();
        const setujuCount = items.filter((i) => i.keputusan === 'setuju').length;
        const sebagianCount = items.filter((i) => i.keputusan === 'setuju_sebagian').length;
        const tolakCount = items.filter((i) => i.keputusan === 'tolak').length;

        confirmSummaryEl.innerHTML =
          `<p style="margin-bottom: 10px; color: #555a7a;">Keputusan yang sudah difinalkan tidak dapat diubah kembali dan akan dikirimkan ke Pengurus Ormawa serta Staff Keuangan.</p>` +
          `<div style="background:#f8f9fc; border:1px solid #e1e3f0; border-radius:8px; padding:12px 14px; font-size:14px;">` +
          `<div>Setuju: <strong>${setujuCount} item</strong> | Setuju Sebagian: <strong>${sebagianCount} item</strong> | Tolak: <strong>${tolakCount} item</strong></div>` +
          `<div style="margin-top:6px;">Total Anggaran Disetujui: <strong style="color:#4338ca;">${formatRupiah(total)}</strong></div>` +
          `</div>`;

        confirmModal.classList.add('open');
      });

      if (confirmSubmitBtn) {
        confirmSubmitBtn.addEventListener('click', async () => {
          confirmSubmitBtn.disabled = true;
          try {
            const resp = await fetch(`/wakil-dekan/proposals/${proposalId}/finalkan`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Accept': 'application/json',
              },
              body: JSON.stringify({ items: collectPayload() }),
            });
            const data = await resp.json();
            if (!resp.ok || !data.ok) {
              confirmModal.classList.remove('open');
              showToast(data.message || 'Gagal memfinalkan keputusan.', true);
              return;
            }
            window.location.href = `/wakil-dekan/proposals/${proposalId}/validasi?saved=final`;
          } catch (err) {
            showToast('Terjadi kesalahan jaringan saat memfinalkan.', true);
          } finally {
            confirmSubmitBtn.disabled = false;
          }
        });
      }
    }

    recalculateTotals();
  }
})();
