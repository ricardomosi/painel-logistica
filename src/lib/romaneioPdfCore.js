import * as jsPDFModule from 'jspdf';
import * as autoTableModule from 'jspdf-autotable';

const jsPDF = jsPDFModule.jsPDF || jsPDFModule.default?.jsPDF || jsPDFModule.default || jsPDFModule;
const autoTable =
  (typeof autoTableModule.default === 'function' && autoTableModule.default) ||
  (typeof autoTableModule.default?.default === 'function' && autoTableModule.default.default) ||
  (typeof autoTableModule.autoTable === 'function' && autoTableModule.autoTable);

// Transparent RGBA tightly-cropped dark-on-white PNG logo (1881x1234, aspect ratio ~1.524:1)
export const COMPANY_LOGO_TRANSPARENT_URL =
  'https://res.cloudinary.com/dyw2bm0p4/image/upload/v1772193840/Gemini_Generated_Image_b4mrdzb4mrdzb4mr_1_dacrgw.png';

let cachedLogoAsset = null;

/**
 * Loads the company PNG logo, preserves full alpha transparency, auto-trims any stray empty border,
 * downscales cleanly to ~440px wide for crisp print DPI without bloated PDFs, and returns exact aspect ratio.
 */
function loadTransparentLogoAsset(url) {
  if (cachedLogoAsset) return Promise.resolve(cachedLogoAsset);
  if (typeof Image === 'undefined') return Promise.resolve(null);

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'Anonymous';
    img.onload = () => {
      try {
        const natW = img.naturalWidth || img.width || 1;
        const natH = img.naturalHeight || img.height || 1;

        if (typeof document !== 'undefined') {
          const targetW = Math.min(natW, 440);
          const targetH = Math.max(1, Math.round((natH / natW) * targetW));
          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');

          if (ctx) {
            ctx.clearRect(0, 0, targetW, targetH);
            ctx.drawImage(img, 0, 0, targetW, targetH);

            // Detect non-transparent bounding box to ensure crisp zero-margin framing
            const imgData = ctx.getImageData(0, 0, targetW, targetH);
            const { data } = imgData;
            let minX = targetW;
            let minY = targetH;
            let maxX = 0;
            let maxY = 0;

            for (let y = 0; y < targetH; y += 1) {
              for (let x = 0; x < targetW; x += 1) {
                const idx = (y * targetW + x) * 4;
                const r = data[idx];
                const g = data[idx + 1];
                const b = data[idx + 2];
                const a = data[idx + 3];
                if (a > 12 && r > 246 && g > 246 && b > 246) {
                  data[idx + 3] = 0;
                  continue;
                }
                if (a > 15) {
                  if (x < minX) minX = x;
                  if (y < minY) minY = y;
                  if (x > maxX) maxX = x;
                  if (y > maxY) maxY = y;
                }
              }
            }
            ctx.putImageData(imgData, 0, 0);

            if (maxX > minX && maxY > minY) {
              const cropW = maxX - minX + 1;
              const cropH = maxY - minY + 1;
              const outCanvas = document.createElement('canvas');
              outCanvas.width = cropW;
              outCanvas.height = cropH;
              const outCtx = outCanvas.getContext('2d');
              if (outCtx) {
                outCtx.clearRect(0, 0, cropW, cropH);
                outCtx.drawImage(canvas, minX, minY, cropW, cropH, 0, 0, cropW, cropH);
                cachedLogoAsset = {
                  dataUrl: outCanvas.toDataURL('image/png'),
                  width: cropW,
                  height: cropH,
                  aspectRatio: cropW / cropH,
                };
                resolve(cachedLogoAsset);
                return;
              }
            }

            cachedLogoAsset = {
              dataUrl: canvas.toDataURL('image/png'),
              width: targetW,
              height: targetH,
              aspectRatio: targetW / targetH,
            };
            resolve(cachedLogoAsset);
            return;
          }
        }

        cachedLogoAsset = {
          dataUrl: img,
          width: natW,
          height: natH,
          aspectRatio: natW / natH,
        };
        resolve(cachedLogoAsset);
      } catch {
        const natW = img.naturalWidth || 1881;
        const natH = img.naturalHeight || 1234;
        cachedLogoAsset = {
          dataUrl: img,
          width: natW,
          height: natH,
          aspectRatio: natW / natH,
        };
        resolve(cachedLogoAsset);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/**
 * Cleans multi-line delivery addresses for print:
 * - Removes technical "(GPS: lat, lng)" tags
 * - Removes redundant standalone "Endereço" labels copied from WhatsApp templates
 * - Collapses stray newlines into clean readable separators so lines never collide with table headers
 */
export function sanitizePrintAddress(rawAddress) {
  const raw = String(rawAddress || '').trim();
  if (!raw) return 'Não informado';

  const withoutGps = raw.replace(/\s*\(GPS:\s*-?\d+\.\d+\s*,\s*-?\d+\.\d+\)/gi, '');
  const cleanedLines = withoutGps
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*endere[cç]o\s*:?\s*/i, '').trim())
    .filter((line) => line.length > 0);

  if (cleanedLines.length === 0) return 'Não informado';
  return cleanedLines.join(' — ').replace(/\s+/g, ' ').trim();
}

function fitLines(doc, text, maxWidth, maxLines = 3) {
  const safe = String(text || '').trim() || '-';
  const split = doc.splitTextToSize(safe, maxWidth);
  if (split.length <= maxLines) return split;
  const trimmed = split.slice(0, maxLines);
  const last = trimmed[maxLines - 1];
  trimmed[maxLines - 1] = last.length > 3 ? `${last.slice(0, -3).trimEnd()}...` : `${last}...`;
  return trimmed;
}

export async function generateRomaneioPdf({ delivery, romaneio, items = [], logoOverride = null }) {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const isMatriz = (delivery?.local_carregamento || 'MATRIZ') === 'MATRIZ';
  const unidadeTexto = isMatriz ? 'Matriz - Mossoró/RN' : 'Filial - Mossoró/RN';
  const romaneioNum = romaneio?.numero_romaneio || delivery?.id || 1;
  const numFormatado = String(romaneioNum).padStart(7, '0');

  const now = new Date();
  const issueDate = now.toLocaleDateString('pt-BR');
  const issueTime = now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  const pageWidth = doc.internal.pageSize.getWidth(); // 210mm
  const pageHeight = doc.internal.pageSize.getHeight(); // 297mm
  const startX = 12;
  const contentWidth = pageWidth - startX * 2; // 186mm
  let currentY = 12;

  // ==========================================
  // 1. TOP HEADER (Logo PNG Transparente Proporcional)
  // ==========================================
  let logoOffset = 0;
  try {
    const logo = logoOverride || (await loadTransparentLogoAsset(COMPANY_LOGO_TRANSPARENT_URL));
    if (logo && logo.dataUrl) {
      const maxLogoW = 28;
      const maxLogoH = 19;
      const aspect = logo.aspectRatio || 1.524;

      let drawW = maxLogoW;
      let drawH = drawW / aspect;
      if (drawH > maxLogoH) {
        drawH = maxLogoH;
        drawW = drawH * aspect;
      }

      // Vertically center logo cleanly against the 20mm company header block
      const logoY = currentY + (20 - drawH) / 2;
      doc.addImage(logo.dataUrl, 'PNG', startX, logoY, drawW, drawH, undefined, 'FAST');
      logoOffset = drawW + 5;
    }
  } catch (e) {
    console.warn('Could not load logo image:', e);
  }

  const textStartX = startX + logoOffset;

  // Left: Empresa & Contato
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('J PATRICIO METAIS COMERCIO LTDA', textStartX, currentY + 3.8);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(65, 75, 90);
  doc.text('E-mail: sac@jpatriciometais.com.br', textStartX, currentY + 8.0);
  doc.text(`CNPJ: 10.725.679/0001-30 (${unidadeTexto})`, textStartX, currentY + 12.0);
  doc.text('Mossoró / RN', textStartX, currentY + 16.0);
  doc.text('Telefone: (84) 3316-3652', textStartX, currentY + 20.0);

  // Right: Título, Número e Data de Geração
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(0, 0, 0);
  doc.text('Romaneio de carga', startX + contentWidth, currentY + 5.2, { align: 'right' });

  doc.setFontSize(15);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(0, 0, 0);
  doc.text(numFormatado, startX + contentWidth, currentY + 13.0, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(70, 70, 70);
  doc.text(`Data de geração: ${issueDate}`, startX + contentWidth, currentY + 19.5, { align: 'right' });

  currentY += 24.5;

  // Linha divisória superior
  doc.setDrawColor(200, 200, 200);
  doc.setLineWidth(0.3);
  doc.line(startX, currentY, startX + contentWidth, currentY);

  currentY += 4.5;

  // ==========================================
  // 2. BLOCO TRANSPORTADORA (Quadro Arredondado sem colisão)
  // ==========================================
  const transpBoxY = currentY;
  const transpBoxHeight = 23.5;

  doc.setDrawColor(125, 135, 148);
  doc.setLineWidth(0.35);
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(startX, transpBoxY, contentWidth, transpBoxHeight, 2, 2, 'S');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(0, 0, 0);
  doc.text('Transportadora', startX + 4, transpBoxY + 5.5);

  const motNomeRaw =
    delivery?.motorista?.nome ||
    (delivery?.placa && delivery.placa.includes('(')
      ? delivery.placa.split('(')[1]?.replace(')', '').trim()
      : 'Frota Própria');
  const placaRaw = delivery?.placa ? delivery.placa.split('(')[0]?.trim() : 'Não informada';

  // Row 1
  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(0, 0, 0);
  doc.text('Razão Social:', startX + 4, transpBoxY + 11.8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(50, 50, 50);
  doc.text('J PATRICIO METAIS COMERCIO LTDA', startX + 23.5, transpBoxY + 11.8);

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(0, 0, 0);
  doc.text('Fantasia:', startX + 78, transpBoxY + 11.8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(50, 50, 50);
  doc.text('J PATRICIO METAIS', startX + 91, transpBoxY + 11.8);

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(0, 0, 0);
  doc.text('Motorista:', startX + 123, transpBoxY + 11.8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(50, 50, 50);
  const motFitted = fitLines(doc, motNomeRaw || 'N/D', 24, 1)[0];
  doc.text(motFitted, startX + 137.5, transpBoxY + 11.8);

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(0, 0, 0);
  doc.text('Placa:', startX + 163, transpBoxY + 11.8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(50, 50, 50);
  const placaFitted = fitLines(doc, placaRaw || 'N/D', 13, 1)[0];
  doc.text(placaFitted, startX + 172, transpBoxY + 11.8);

  // Row 2
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(0, 0, 0);
  doc.text('CNPJ/CPF:', startX + 4, transpBoxY + 18.4);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(50, 50, 50);
  doc.text('10.725.679/0001-30', startX + 20.5, transpBoxY + 18.4);

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(0, 0, 0);
  doc.text('Fone:', startX + 78, transpBoxY + 18.4);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(50, 50, 50);
  doc.text('(84) 3316-3652', startX + 87.5, transpBoxY + 18.4);

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(0, 0, 0);
  doc.text('Saída:', startX + 123, transpBoxY + 18.4);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(50, 50, 50);
  doc.text(delivery?.local_carregamento || 'MATRIZ', startX + 133, transpBoxY + 18.4);

  currentY += transpBoxHeight + 4.5;

  // ==========================================
  // 3. BLOCO DESTINATÁRIO & CARGA (Altura 100% dinâmica — ZERO colisão!)
  // ==========================================
  const destBoxY = currentY;
  const destStartPage = doc.internal.getNumberOfPages();

  const boletoNf = String(delivery?.boleto || `ENT-${delivery?.id || '001'}`).trim();
  const clienteNome = String(delivery?.cliente || 'Não informado').replace(/\s+/g, ' ').trim();
  const enderecoLimpo = sanitizePrintAddress(delivery?.endereco);

  doc.setFontSize(8);
  const lineH = 4.0;

  // Linha 1: Nota fiscal / Boleto (esquerda) + Destinatário (direita com wrap seguro)
  const row1Y = destBoxY + 5.8;
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(0, 0, 0);
  doc.text('Nota fiscal / Boleto:', startX + 4, row1Y);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(40, 40, 40);
  const boletoFitted = fitLines(doc, boletoNf, 36, 1)[0];
  doc.text(boletoFitted, startX + 33, row1Y);

  const destLabelX = startX + 72;
  const destValueX = startX + 91.5;
  const destMaxW = startX + contentWidth - destValueX - 4;
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(0, 0, 0);
  doc.text('Destinatário:', destLabelX, row1Y);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(40, 40, 40);
  const clienteLines = fitLines(doc, clienteNome, destMaxW, 2);
  doc.text(clienteLines, destValueX, row1Y);

  const row1BottomY = row1Y + (clienteLines.length - 1) * lineH;

  // Linha 2: Endereço destinatário (com wrap multi-linha dinâmico e cálculo exato de altura)
  const row2Y = row1BottomY + 5.6;
  const addrLabelX = startX + 4;
  const addrValueX = startX + 37.5;
  const addrMaxW = startX + contentWidth - addrValueX - 4;

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(0, 0, 0);
  doc.text('Endereço destinatário:', addrLabelX, row2Y);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(40, 40, 40);
  const enderecoLines = fitLines(doc, enderecoLimpo, addrMaxW, 3);
  doc.text(enderecoLines, addrValueX, row2Y);

  const row2BottomY = row2Y + (enderecoLines.length - 1) * lineH;

  // Espaçamento garantido entre última linha do endereço e o cabeçalho da tabela
  const tableStartY = row2BottomY + 4.8;

  // Format table data
  const tableData = items.map((item, idx) => {
    const qtd = Number(item.quantidade) || 0;
    const pesoUnit = Number(item.peso_unitario_kg) || 0;
    const valorUnit = Number(item.valor_unitario) || 0;
    const valorTotal = Number(item.valor_total) || qtd * valorUnit;

    return [
      item.codigo_material || String(idx + 1).padStart(2, '0'),
      item.nome_material || 'Material Diverso',
      item.unidade || 'UN',
      pesoUnit > 0 ? `${pesoUnit.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} kg` : '-',
      qtd.toLocaleString('pt-BR'),
      valorUnit > 0 ? `R$ ${valorUnit.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : '-',
      valorTotal > 0 ? `R$ ${valorTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : '-',
    ];
  });

  // Calculate Grand Totals
  const totalQtd = items.reduce((sum, it) => sum + (Number(it.quantidade) || 0), 0);
  const totalPeso = items.reduce(
    (sum, it) =>
      sum +
      (Number(it.peso_total_kg) || (Number(it.quantidade) || 0) * (Number(it.peso_unitario_kg) || 0) || 0),
    0
  );
  const totalValor = items.reduce(
    (sum, it) =>
      sum +
      (Number(it.valor_total) || (Number(it.quantidade) || 0) * (Number(it.valor_unitario) || 0) || 0),
    0
  );

  autoTable(doc, {
    startY: tableStartY,
    margin: { left: startX + 0.4, right: startX + 0.4, bottom: 24 },
    head: [
      ['Código', 'Descrição do Material', 'Unid', 'Peso Unit.', 'Quant.', 'Valor Unit. (R$)', 'Valor Total (R$)'],
    ],
    body:
      tableData.length > 0
        ? tableData
        : [['-', 'Nenhum material adicionado', '-', '-', '0', '-', 'R$ 0,00']],
    theme: 'plain',
    headStyles: {
      fillColor: [243, 245, 248],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
      fontSize: 7.8,
      cellPadding: { top: 2.4, right: 2, bottom: 2.4, left: 2 },
      lineWidth: { top: 0.3, bottom: 0.3 },
      lineColor: [180, 188, 198],
      halign: 'left',
    },
    columnStyles: {
      0: { cellWidth: 20, halign: 'left' },
      1: { cellWidth: 69.2, halign: 'left' },
      2: { cellWidth: 14, halign: 'center' },
      3: { cellWidth: 22, halign: 'right' },
      4: { cellWidth: 18, halign: 'right' },
      5: { cellWidth: 21, halign: 'right' },
      6: { cellWidth: 21, halign: 'right' },
    },
    styles: {
      fontSize: 8,
      cellPadding: { top: 2.2, right: 2, bottom: 2.2, left: 2 },
      textColor: [15, 23, 42],
      lineColor: [226, 232, 240],
      lineWidth: { bottom: 0.15 },
      overflow: 'linebreak',
    },
    alternateRowStyles: {
      fillColor: [255, 255, 255],
    },
  });

  const tableFinalY = doc.lastAutoTable?.finalY || tableStartY + 18;
  const destEndPage = doc.internal.getNumberOfPages();

  // Subtotais com respiro limpo abaixo da tabela
  const subtotalY = tableFinalY + 6.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(0, 0, 0);
  doc.text(`Quant. total: ${totalQtd.toLocaleString('pt-BR')}`, startX + contentWidth - 96, subtotalY, {
    align: 'right',
  });
  doc.text(
    `Peso total: ${totalPeso.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} kg`,
    startX + contentWidth - 46,
    subtotalY,
    { align: 'right' }
  );
  doc.text(
    `Preço total: R$ ${totalValor.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`,
    startX + contentWidth - 4,
    subtotalY,
    { align: 'right' }
  );

  const boxBottomY = subtotalY + 4.5;

  // Desenha moldura arredondada do bloco (se manteve na mesma página, envolve tudo; senão fecha o rodapé limpo)
  doc.setDrawColor(125, 135, 148);
  doc.setLineWidth(0.35);
  if (destEndPage === destStartPage) {
    doc.roundedRect(startX, destBoxY, contentWidth, boxBottomY - destBoxY, 2, 2, 'S');
  } else {
    doc.line(startX, boxBottomY, startX + contentWidth, boxBottomY);
  }

  currentY = boxBottomY + 5;

  // ==========================================
  // 4. OBSERVAÇÕES (altura dinâmica multi-linha)
  // ==========================================
  if (romaneio?.observacoes && romaneio.observacoes.trim()) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    const obsLines = fitLines(doc, romaneio.observacoes.trim(), contentWidth - 26, 4);
    const obsBoxHeight = Math.max(11, obsLines.length * 4.0 + 6.5);

    if (currentY + obsBoxHeight > pageHeight - 38) {
      doc.addPage();
      currentY = 16;
    }

    doc.setDrawColor(180, 188, 198);
    doc.setLineWidth(0.3);
    doc.roundedRect(startX, currentY, contentWidth, obsBoxHeight, 1.5, 1.5, 'S');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(0, 0, 0);
    doc.text('Observações:', startX + 3.5, currentY + 5.2);

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(55, 65, 81);
    doc.text(obsLines, startX + 23.5, currentY + 5.2);

    currentY += obsBoxHeight + 5;
  }

  // ==========================================
  // 5. ASSINATURAS & TERMO DE RECEBIMENTO
  // ==========================================
  if (currentY > 246) {
    doc.addPage();
    currentY = 24;
  }
  const signY = Math.max(currentY + 8, 244);

  doc.setDrawColor(100, 100, 100);
  doc.setLineWidth(0.3);
  doc.line(startX + 10, signY + 10, startX + 75, signY + 10);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(0, 0, 0);
  doc.text('RESPONSÁVEL PELA EXPEDIÇÃO', startX + 42.5, signY + 14.5, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(80, 80, 80);
  doc.text('J Patricio Metais Comércio Ltda', startX + 42.5, signY + 18.5, { align: 'center' });

  doc.line(startX + 110, signY + 10, startX + 175, signY + 10);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(0, 0, 0);
  doc.text('RECEBIDO POR (DESTINATÁRIO)', startX + 142.5, signY + 14.5, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(80, 80, 80);
  doc.text('Assinatura / Carimbo / Data', startX + 142.5, signY + 18.5, { align: 'center' });

  // ==========================================
  // 6. RODAPÉ EM TODAS AS PÁGINAS
  // ==========================================
  const totalPages = doc.internal.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(220, 220, 220);
    doc.setLineWidth(0.2);
    doc.line(startX, 282, startX + contentWidth, 282);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 100, 100);
    doc.text(
      `Romaneio gerado ${issueDate} às ${issueTime}${totalPages > 1 ? ` • Página ${p} de ${totalPages}` : ''}`,
      startX,
      287
    );

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(0, 0, 0);
    doc.text('J PATRICIO METAIS', startX + contentWidth, 287, { align: 'right' });
  }

  return doc;
}

export async function downloadRomaneioPdf(params) {
  const doc = await generateRomaneioPdf(params);
  const romaneioNum = params.romaneio?.numero_romaneio || params.delivery?.id || 1;
  doc.save(`Romaneio_${String(romaneioNum).padStart(7, '0')}_JPatricio.pdf`);
}

export async function printRomaneioPdf(params) {
  try {
    const doc = await generateRomaneioPdf(params);
    const blob = doc.output('blob');
    const blobUrl = URL.createObjectURL(blob);

    let printIframe = document.getElementById('romaneio-print-iframe');
    if (!printIframe) {
      printIframe = document.createElement('iframe');
      printIframe.id = 'romaneio-print-iframe';
      printIframe.style.position = 'fixed';
      printIframe.style.right = '0';
      printIframe.style.bottom = '0';
      printIframe.style.width = '0';
      printIframe.style.height = '0';
      printIframe.style.border = '0';
      document.body.appendChild(printIframe);
    }

    printIframe.src = blobUrl;
    printIframe.onload = () => {
      setTimeout(() => {
        try {
          printIframe.contentWindow?.focus();
          printIframe.contentWindow?.print();
        } catch {
          window.open(blobUrl, '_blank');
        }
      }, 250);
    };
  } catch (err) {
    console.error('Erro ao acionar impressão:', err);
    window.print();
  }
}

export default {
  generateRomaneioPdf,
  downloadRomaneioPdf,
  printRomaneioPdf,
  sanitizePrintAddress,
};
