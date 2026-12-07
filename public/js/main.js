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
        await fetch('/wakil-dekan/notifications/read-all', { method: 'POST' });
        document.querySelectorAll('.notif-item.unread').forEach((el) => el.classList.remove('unread'));
        const badge = document.getElementById('notifBadge');
        if (badge) badge.style.display = 'none';
      });
    }

    document.querySelectorAll('.notif-item[data-notif-id]').forEach((item) => {
      item.addEventListener('click', async () => {
        const id = item.getAttribute('data-notif-id');
        if (id) {
          await fetch(`/wakil-dekan/notifications/${id}/read`, { method: 'POST' });
        }
      });
    });
  }

  // PDF Preview Modal
  const pdfModal = document.getElementById('pdfPreviewModal');
  const pdfFrame = document.getElementById('pdfPreviewFrame');
  const pdfTitle = document.getElementById('pdfPreviewTitle');
  const pdfDownloadLink = document.getElementById('pdfDownloadLink');

  document.querySelectorAll('[data-pdf-url]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const url = btn.getAttribute('data-pdf-url');
      const name = btn.getAttribute('data-pdf-name') || 'Dokumen Proposal';
      if (pdfModal && pdfFrame) {
        pdfTitle.textContent = name;
        pdfFrame.src = url;
        if (pdfDownloadLink) pdfDownloadLink.href = url;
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
})();
