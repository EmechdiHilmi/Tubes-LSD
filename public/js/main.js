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

    const markAllBtn = document.getElementById('markAllReadBtn');
    if (markAllBtn) {
      markAllBtn.addEventListener('click', async () => {
        await fetch('/notifications/read-all', { method: 'POST' });
        document.querySelectorAll('.notif-item.unread').forEach((el) => el.classList.remove('unread'));
        const badge = document.getElementById('notifBadge');
        if (badge) badge.style.display = 'none';
      });
    }

    document.querySelectorAll('.notif-item[data-notif-id]').forEach((item) => {
      item.addEventListener('click', async () => {
        const id = item.getAttribute('data-notif-id');
        if (id) {
          await fetch(`/notifications/${id}/read`, { method: 'POST' });
        }
      });
    });
  }

  // PDF / Image Preview Modal
  const pdfModal = document.getElementById('pdfPreviewModal');
  const pdfFrame = document.getElementById('pdfPreviewFrame');
  const imgFrame = document.getElementById('imgPreviewFrame');
  const pdfTitle = document.getElementById('pdfPreviewTitle');
  const pdfDownloadLink = document.getElementById('pdfDownloadLink');

  document.querySelectorAll('[data-pdf-url]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const url = btn.getAttribute('data-pdf-url');
      const name = btn.getAttribute('data-pdf-name') || 'Dokumen Proposal';
      if (pdfModal && (pdfFrame || imgFrame)) {
        pdfTitle.textContent = name;
        const isImage = /\.(png|jpe?g|gif|webp)(\?.*)?$/i.test(url || '');
        if (imgFrame && isImage) {
          if (pdfFrame) {
            pdfFrame.src = '';
            pdfFrame.style.display = 'none';
          }
          imgFrame.src = url;
          imgFrame.style.display = 'block';
        } else {
          if (imgFrame) {
            imgFrame.src = '';
            imgFrame.style.display = 'none';
          }
          if (pdfFrame) {
            pdfFrame.src = url;
            pdfFrame.style.display = 'block';
          }
        }
        if (pdfDownloadLink) pdfDownloadLink.href = url;
        pdfModal.classList.add('open');
      }
    });
  });

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const modal = btn.closest('.modal-backdrop');
      if (modal) modal.classList.remove('open');
      if (modal === pdfModal) {
        if (pdfFrame) pdfFrame.src = '';
        if (imgFrame) imgFrame.src = '';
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

  // Ormawa Dynamic RAB Form (FR-02 & FR-17)
  const rabBody = document.getElementById('rabTableBody');
  const btnAddRab = document.getElementById('btnAddRabRow');
  const ormawaTotalEl = document.getElementById('ormawaTotalRabDisplay');

  if (rabBody && ormawaTotalEl) {
    function recalcOrmawaTotal() {
      let sum = 0;
      rabBody.querySelectorAll('.rab-cost-input').forEach((inp) => {
        sum += Number(inp.value) || 0;
      });
      ormawaTotalEl.textContent = 'Total RAB : ' + formatRupiah(sum);
    }

    function bindRowEvents(row) {
      const costInp = row.querySelector('.rab-cost-input');
      if (costInp) costInp.addEventListener('input', recalcOrmawaTotal);

      const delBtn = row.querySelector('.btn-remove-rab');
      if (delBtn) {
        delBtn.addEventListener('click', () => {
          if (rabBody.querySelectorAll('.rab-row').length <= 1) {
            showToast('Minimal satu baris komponen RAB harus tersedia.', true);
            return;
          }
          row.remove();
          recalcOrmawaTotal();
        });
      }
    }

    rabBody.querySelectorAll('.rab-row').forEach(bindRowEvents);
    recalcOrmawaTotal();

    if (btnAddRab) {
      btnAddRab.addEventListener('click', () => {
        const tr = document.createElement('tr');
        tr.className = 'rab-row';
        tr.innerHTML =
          '<td><input type="text" name="komponen[]" class="rab-input" placeholder="Komponen" required /></td>' +
          '<td style="width:170px;"><input type="number" name="biaya[]" class="rab-input rab-cost-input" min="0" step="1000" placeholder="0" required /></td>' +
          '<td><input type="text" name="keterangan[]" class="rab-input" placeholder="Keterangan" /></td>' +
          '<td class="text-center" style="width:95px;"><button type="button" class="btn btn-danger-outline btn-sm btn-remove-rab">Hapus</button></td>';
        rabBody.appendChild(tr);
        bindRowEvents(tr);
      });
    }
  }

  // Ormawa PDF upload label update
  const pdfFileInput = document.getElementById('dokumen_pdf');
  const pdfFileLabel = document.getElementById('proposalFileLabel');
  const proposalDropzone = document.getElementById('proposalDropzone');
  if (pdfFileInput && pdfFileLabel) {
    pdfFileInput.addEventListener('change', () => {
      if (pdfFileInput.files && pdfFileInput.files[0]) {
        pdfFileLabel.textContent = 'File dipilih: ' + pdfFileInput.files[0].name;
        if (proposalDropzone) proposalDropzone.classList.add('has-file');
      }
    });
  }

  // Ormawa Upload Nota Modal (FR-08)
  const uploadNotaModal = document.getElementById('uploadNotaModal');
  const uploadNotaForm = document.getElementById('uploadNotaForm');
  const notaModalSubtitle = document.getElementById('notaModalSubtitle');
  const notaRowsContainer = document.getElementById('notaRowsContainer');
  const btnAddNotaRow = document.getElementById('btnAddNotaRow');

  function openNotaModalForButton(btn) {
    if (!uploadNotaModal || !uploadNotaForm) return;
    const pid = btn.getAttribute('data-proposal-id');
    const title = btn.getAttribute('data-proposal-title');
    const budget = btn.getAttribute('data-budget');
    uploadNotaForm.action = `/ormawa/laporan/${pid}/nota`;
    if (notaModalSubtitle) {
      notaModalSubtitle.textContent = `${title} (Anggaran Disetujui: ${budget})`;
    }
    uploadNotaModal.classList.add('open');
  }

  document.querySelectorAll('.btn-open-nota-modal').forEach((btn) => {
    btn.addEventListener('click', () => openNotaModalForButton(btn));
  });

  if (btnAddNotaRow && notaRowsContainer) {
    btnAddNotaRow.addEventListener('click', () => {
      const div = document.createElement('div');
      div.className = 'nota-upload-row';
      div.innerHTML =
        '<div class="form-group" style="margin-bottom:0;"><label style="font-size:13px;">Komponen Belanja</label><input type="text" name="nota_komponen" class="rab-input" placeholder="Komponen" required /></div>' +
        '<div class="form-group" style="margin-bottom:0;"><label style="font-size:13px;">Nominal Nota (Rp)</label><input type="number" name="nota_nominal" class="rab-input" min="1" placeholder="500000" required /></div>' +
        '<div class="form-group" style="margin-bottom:0;"><label style="font-size:13px;">File Nota (PDF/JPG/PNG)</label><input type="file" name="nota_files" accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png" required /></div>';
      notaRowsContainer.appendChild(div);
    });
  }

  if (window.__autoOpenNotaProposalId) {
    const targetBtn = document.querySelector(`.btn-open-nota-modal[data-proposal-id="${window.__autoOpenNotaProposalId}"]`);
    if (targetBtn) openNotaModalForButton(targetBtn);
  }
})();
