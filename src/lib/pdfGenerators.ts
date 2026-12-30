import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import * as XLSX from 'xlsx';
import type { Business, BusinessSettings, Member, Payment } from '../types/erp';
import { getCategoryDefinition } from '../config/businessCategories';
import { formatDateDisplay } from './formatters';

function formatMoneyPlain(amount: number, currency = 'INR'): string {
  return `${currency} ${(Number(amount) || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function downloadPaymentReceiptPdf(
  payment: Payment,
  business: Business,
  settings?: BusinessSettings | null
): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const margin = 48;
  let y = 52;

  // Header band
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageW, 108, 'F');

  if (settings?.receiptShowLogo !== false && business.logoDataUrl?.startsWith('data:image')) {
    try {
      doc.addImage(business.logoDataUrl, 'JPEG', margin, 26, 52, 52);
    } catch {
      // Ignore invalid logo format
    }
  }

  const textStartX =
    settings?.receiptShowLogo !== false && business.logoDataUrl?.startsWith('data:image')
      ? margin + 68
      : margin;

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text(business.name, textStartX, 46);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  const subParts = [
    settings?.receiptHeader || getCategoryDefinition(business.category).name,
    business.phone ? `Tel: ${business.phone}` : '',
    business.taxId ? `Tax/Reg ID: ${business.taxId}` : '',
  ].filter(Boolean);
  doc.text(subParts.join('  |  '), textStartX, 64);

  if (settings?.receiptShowAddress !== false && business.address) {
    doc.text(`${business.address}${business.city ? `, ${business.city}` : ''}`, textStartX, 80);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('OFFICIAL FEE RECEIPT', pageW - margin, 46, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`#${payment.receiptNumber}`, pageW - margin, 64, { align: 'right' });
  doc.text(`Date: ${formatDateDisplay(payment.paidDate)}`, pageW - margin, 80, { align: 'right' });

  y = 140;
  doc.setTextColor(15, 23, 42);

  // Status banner
  const statusLabel =
    payment.status === 'verified'
      ? 'VERIFIED PAYMENT'
      : payment.status === 'refunded'
      ? 'REFUNDED'
      : payment.status.toUpperCase();
  doc.setFillColor(241, 245, 249);
  doc.roundedRect(margin, y, pageW - margin * 2, 34, 4, 4, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(`Status: ${statusLabel}`, margin + 14, y + 21);
  doc.setFont('helvetica', 'normal');
  doc.text(
    `Channel: ${payment.channel.toUpperCase()} (${payment.method.replace('_', ' ').toUpperCase()})`,
    pageW - margin - 14,
    y + 21,
    { align: 'right' }
  );

  y += 58;

  // Member & Transaction details columns
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139);
  doc.text('BILLED TO', margin, y);
  doc.text('PAYMENT METADATA', pageW / 2 + 10, y);

  y += 18;
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.text(payment.memberName, margin, y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`Member ID: ${payment.memberCode || payment.memberId}`, margin, y + 16);
  if (payment.memberMobile) {
    doc.text(`Mobile: ${payment.memberMobile}`, margin, y + 32);
  }

  doc.text(`Plan: ${payment.planName || 'General Fee'}`, pageW / 2 + 10, y);
  doc.text(
    `Type: ${payment.paymentType.replace(/_/g, ' ').toUpperCase()}`,
    pageW / 2 + 10,
    y + 16
  );
  doc.text(`Recorded By: ${payment.recordedByName}`, pageW / 2 + 10, y + 32);
  if (payment.gatewayPaymentId) {
    doc.text(`Gateway Ref: ${payment.gatewayPaymentId}`, pageW / 2 + 10, y + 48);
  }

  y += 78;

  // Line items table header
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.rect(margin, y, pageW - margin * 2, 28, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('DESCRIPTION', margin + 12, y + 18);
  doc.text('AMOUNT', pageW - margin - 12, y + 18, { align: 'right' });

  y += 28;
  const rows: Array<[string, string]> = [
    [
      `${payment.planName || 'Membership Fee'} (${payment.paymentType.replace(/_/g, ' ')})`,
      formatMoneyPlain(payment.amount, business.currency),
    ],
    ['Discount Applied', `- ${formatMoneyPlain(payment.discount, business.currency)}`],
    ['Net Paid Amount', formatMoneyPlain(payment.netAmount, business.currency)],
    ['Remaining Balance Due After Payment', formatMoneyPlain(payment.dueAmountAfter, business.currency)],
  ];

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  rows.forEach(([label, val], idx) => {
    const isTotal = idx === 2;
    doc.setDrawColor(226, 232, 240);
    doc.rect(margin, y, pageW - margin * 2, 30, 'S');
    if (isTotal) doc.setFont('helvetica', 'bold');
    else doc.setFont('helvetica', 'normal');
    doc.text(label, margin + 12, y + 19);
    doc.text(val, pageW - margin - 12, y + 19, { align: 'right' });
    y += 30;
  });

  if (payment.notes) {
    y += 24;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text('Notes:', margin, y);
    doc.setFont('helvetica', 'normal');
    doc.text(payment.notes, margin, y + 15, { maxWidth: pageW - margin * 2 });
  }

  // Footer
  const footerY = doc.internal.pageSize.getHeight() - 72;
  doc.setDrawColor(226, 232, 240);
  doc.line(margin, footerY - 12, pageW - margin, footerY - 12);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text(
    settings?.receiptFooter || 'This is a computer-generated official receipt. Thank you for your patronage.',
    margin,
    footerY + 4,
    { maxWidth: pageW - margin * 2 }
  );

  doc.save(`${payment.receiptNumber}.pdf`);
}

export async function downloadMemberIdCardPdf(member: Member, business: Business): Promise<void> {
  const cat = getCategoryDefinition(business.category);
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'pt',
    format: [252, 158], // CR80-proportioned card
  });

  // Card background
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 252, 42, 'F');
  doc.setFillColor(248, 250, 252);
  doc.rect(0, 42, 252, 116, 'F');

  // Header business name
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text(business.name, 12, 20, { maxWidth: 165 });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.text(`${cat.shortLabel.toUpperCase()} MEMBER PASS`, 12, 33);

  doc.setFont('courier', 'bold');
  doc.setFontSize(9);
  doc.text(member.memberCode, 240, 25, { align: 'right' });

  // Member Photo
  if (member.photoDataUrl?.startsWith('data:image')) {
    try {
      doc.addImage(member.photoDataUrl, 'JPEG', 12, 52, 46, 54);
    } catch {
      doc.setDrawColor(203, 213, 225);
      doc.rect(12, 52, 46, 54);
    }
  } else {
    doc.setFillColor(226, 232, 240);
    doc.rect(12, 52, 46, 54, 'F');
    doc.setTextColor(71, 85, 105);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text(member.fullName.slice(0, 2).toUpperCase(), 35, 83, { align: 'center' });
  }

  // Details
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(member.fullName, 66, 62, { maxWidth: 126 });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`Mobile: ${member.mobile}`, 66, 75);
  doc.text(`Plan: ${member.planName}`, 66, 86, { maxWidth: 126 });
  doc.text(`Valid Until: ${formatDateDisplay(member.membershipExpiryDate)}`, 66, 97);

  let detailY = 108;
  cat.customMemberFields
    .filter((f) => f.showOnIdCard && member.categoryData?.[f.key])
    .slice(0, 2)
    .forEach((f) => {
      doc.text(`${f.label}: ${member.categoryData?.[f.key]}`, 66, detailY, { maxWidth: 126 });
      detailY += 10;
    });

  // QR Code
  try {
    const qrPayload = JSON.stringify({
      biz: business.id,
      code: member.memberCode,
      name: member.fullName,
      exp: member.membershipExpiryDate,
    });
    const qrDataUrl = await QRCode.toDataURL(qrPayload, { margin: 1, width: 120 });
    doc.addImage(qrDataUrl, 'PNG', 196, 54, 44, 44);
  } catch {
    // Skip QR on failure
  }

  // Footer strip
  doc.setFillColor(226, 232, 240);
  doc.rect(0, 140, 252, 18, 'F');
  doc.setTextColor(51, 65, 85);
  doc.setFontSize(7);
  doc.text(
    `Status: ${member.status.toUpperCase()}  |  Issued: ${formatDateDisplay(member.registrationDate)}`,
    12,
    151
  );

  doc.save(`${member.memberCode}_ID_Card.pdf`);
}

export function exportTableToExcel(
  filename: string,
  sheetName: string,
  rows: Array<Record<string, string | number | boolean>>
): void {
  const worksheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName.slice(0, 31));
  XLSX.writeFile(workbook, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`);
}

export function exportReportToPdf(
  title: string,
  businessName: string,
  columns: string[],
  rows: Array<Array<string | number>>,
  summaryLines: string[] = []
): void {
  const doc = new jsPDF({ orientation: columns.length > 5 ? 'landscape' : 'portrait', unit: 'pt', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 36;
  let y = 44;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(15, 23, 42);
  doc.text(`${businessName} — ${title}`, margin, y);

  y += 16;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text(`Generated ${new Date().toLocaleString()}`, margin, y);
  y += 18;

  if (summaryLines.length > 0) {
    doc.setFillColor(248, 250, 252);
    doc.rect(margin, y, pageW - margin * 2, summaryLines.length * 14 + 14, 'F');
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(9.5);
    summaryLines.forEach((line, idx) => {
      doc.text(line, margin + 10, y + 16 + idx * 14);
    });
    y += summaryLines.length * 14 + 26;
  }

  const colW = (pageW - margin * 2) / columns.length;

  const drawHeader = () => {
    doc.setFillColor(15, 23, 42);
    doc.rect(margin, y, pageW - margin * 2, 24, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    columns.forEach((col, i) => {
      doc.text(String(col).slice(0, 22), margin + i * colW + 6, y + 15);
    });
    y += 24;
  };

  drawHeader();
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);

  rows.forEach((row, idx) => {
    if (y > pageH - 48) {
      doc.addPage();
      y = 40;
      drawHeader();
    }
    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(margin, y, pageW - margin * 2, 20, 'F');
    }
    doc.setTextColor(15, 23, 42);
    row.forEach((cell, i) => {
      doc.text(String(cell ?? '').slice(0, 26), margin + i * colW + 6, y + 13);
    });
    y += 20;
  });

  doc.save(`${title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.pdf`);
}
