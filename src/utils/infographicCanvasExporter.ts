import {
  INFOGRAPHIC_HEADER,
  INFOGRAPHIC_QUICK_RULES,
  INFOGRAPHIC_SECTIONS,
  InfographicSection,
  InfographicSectionId,
  InfographicStep,
} from '../data/infographicManualData';

const CANVAS_WIDTH = 1440;
const OUTER_PAD = 56;
const CONTENT_WIDTH = CANVAS_WIDTH - OUTER_PAD * 2;
const FONT_HEAD = '"Prompt", "Sarabun", "Noto Sans Thai", sans-serif';
const FONT_BODY = '"Sarabun", "Prompt", "Noto Sans Thai", sans-serif';

interface WrappedTextBlock {
  lines: string[];
  height: number;
}

function wrapThaiText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  lineHeight: number
): WrappedTextBlock {
  if (!text) return { lines: [], height: 0 };

  const paragraphs = text.split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    if (!para.trim()) {
      lines.push('');
      continue;
    }

    // Use Intl.Segmenter for clean Thai word boundaries when available
    let tokens: string[] = [];
    const AnyIntl = Intl as unknown as {
      Segmenter?: new (
        locale: string,
        opts: { granularity: 'word' }
      ) => { segment: (input: string) => Iterable<{ segment: string }> };
    };
    if (typeof AnyIntl?.Segmenter === 'function') {
      const seg = new AnyIntl.Segmenter('th', { granularity: 'word' });
      tokens = Array.from(seg.segment(para), (s) => s.segment);
    } else {
      tokens = para.split(/(\s+)/);
    }

    let current = '';
    for (const token of tokens) {
      const candidate = current + token;
      if (ctx.measureText(candidate).width <= maxWidth || !current) {
        current = candidate;
      } else {
        lines.push(current.trimEnd());
        current = token.trimStart();
      }
    }
    if (current) lines.push(current.trimEnd());
  }

  return {
    lines,
    height: lines.length * lineHeight,
  };
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawBrutalBox(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string,
  shadowOffset = 6,
  borderWidth = 2.5
) {
  if (shadowOffset > 0) {
    drawRoundedRect(ctx, x + shadowOffset, y + shadowOffset, w, h, r);
    ctx.fillStyle = '#0A0A0A';
    ctx.fill();
  }
  drawRoundedRect(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = borderWidth;
  ctx.strokeStyle = '#0A0A0A';
  ctx.stroke();
}

interface MeasuredStep {
  step: InfographicStep;
  titleLines: string[];
  subtitleLines: string[];
  itemBlocks: string[][];
  noteLines: string[];
  noteHeight: number;
  cardHeight: number;
}

function measureStepCard(
  ctx: CanvasRenderingContext2D,
  step: InfographicStep,
  cardWidth: number
): MeasuredStep {
  const innerPadX = 28;
  const textAreaW = cardWidth - innerPadX * 2 - 74; // space for step number badge on left

  ctx.font = `700 24px ${FONT_HEAD}`;
  const titleWrap = wrapThaiText(ctx, step.title, textAreaW, 32);

  ctx.font = `600 18px ${FONT_BODY}`;
  const subtitleWrap = wrapThaiText(ctx, step.subtitle, textAreaW, 25);

  ctx.font = `500 19px ${FONT_BODY}`;
  const bulletTextW = cardWidth - innerPadX * 2 - 28;
  const itemBlocks: string[][] = [];
  let itemsTotalH = 0;
  for (const item of step.items) {
    const wrapped = wrapThaiText(ctx, item, bulletTextW, 28);
    itemBlocks.push(wrapped.lines);
    itemsTotalH += wrapped.height + 10;
  }

  let noteLines: string[] = [];
  let noteHeight = 0;
  if (step.highlightNote) {
    ctx.font = `700 18px ${FONT_BODY}`;
    const noteWrap = wrapThaiText(
      ctx,
      `${step.highlightNote.label}: ${step.highlightNote.text}`,
      cardWidth - innerPadX * 2 - 36,
      26
    );
    noteLines = noteWrap.lines;
    noteHeight = noteWrap.height + 28;
  }

  const headerH = Math.max(58, titleWrap.height + subtitleWrap.height + 6);
  const cardHeight =
    24 + // top pad
    headerH +
    18 + // gap to divider
    18 + // gap after divider
    itemsTotalH +
    (noteHeight > 0 ? noteHeight + 12 : 0) +
    18; // bottom pad

  return {
    step,
    titleLines: titleWrap.lines,
    subtitleLines: subtitleWrap.lines,
    itemBlocks,
    noteLines,
    noteHeight,
    cardHeight,
  };
}

function drawStepCard(
  ctx: CanvasRenderingContext2D,
  measured: MeasuredStep,
  x: number,
  y: number,
  w: number,
  sectionAccent: string
) {
  const { step, titleLines, subtitleLines, itemBlocks, noteLines, noteHeight, cardHeight } =
    measured;

  drawBrutalBox(ctx, x, y, w, cardHeight, 18, '#FFFFFF', 5, 2.5);

  const innerPadX = 28;
  let curY = y + 24;

  // Number box
  drawBrutalBox(ctx, x + innerPadX, curY, 58, 54, 12, sectionAccent, 3, 2);
  ctx.fillStyle = '#0A0A0A';
  ctx.font = `800 22px ${FONT_HEAD}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(step.stepNumber, x + innerPadX + 29, curY + 28);

  // Title & subtitle
  const textX = x + innerPadX + 74;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#0A0A0A';
  ctx.font = `700 24px ${FONT_HEAD}`;
  let titleY = curY;
  for (const line of titleLines) {
    ctx.fillText(line, textX, titleY);
    titleY += 32;
  }

  ctx.fillStyle = '#475569';
  ctx.font = `600 18px ${FONT_BODY}`;
  let subY = titleY + 2;
  for (const line of subtitleLines) {
    ctx.fillText(line, textX, subY);
    subY += 25;
  }

  const headerBottom = Math.max(curY + 58, subY);
  curY = headerBottom + 16;

  // Hairline divider
  ctx.beginPath();
  ctx.moveTo(x + innerPadX, curY);
  ctx.lineTo(x + w - innerPadX, curY);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#E2E8F0';
  ctx.stroke();

  curY += 18;

  // Bullet items
  ctx.font = `500 19px ${FONT_BODY}`;
  for (const lines of itemBlocks) {
    // Crisp square bullet
    ctx.fillStyle = '#0A0A0A';
    ctx.fillRect(x + innerPadX + 4, curY + 9, 8, 8);

    ctx.fillStyle = '#1E293B';
    for (const line of lines) {
      ctx.fillText(line, x + innerPadX + 24, curY);
      curY += 28;
    }
    curY += 10;
  }

  // Optional Highlight Note
  if (step.highlightNote && noteLines.length > 0) {
    curY += 4;
    const noteBg =
      step.highlightNote.tone === 'warning'
        ? '#FEF3C7'
        : step.highlightNote.tone === 'success'
        ? '#DCFCE7'
        : '#DBEAFE';

    drawBrutalBox(ctx, x + innerPadX, curY, w - innerPadX * 2, noteHeight, 12, noteBg, 0, 2);

    ctx.fillStyle = '#0A0A0A';
    ctx.font = `700 18px ${FONT_BODY}`;
    let ny = curY + 14;
    for (const line of noteLines) {
      ctx.fillText(line, x + innerPadX + 18, ny);
      ny += 26;
    }
  }
}

function drawFlowConnector(ctx: CanvasRenderingContext2D, centerX: number, topY: number) {
  ctx.strokeStyle = '#0A0A0A';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(centerX, topY);
  ctx.lineTo(centerX, topY + 20);
  ctx.stroke();

  ctx.fillStyle = '#0A0A0A';
  ctx.beginPath();
  ctx.moveTo(centerX - 8, topY + 18);
  ctx.lineTo(centerX + 8, topY + 18);
  ctx.lineTo(centerX, topY + 28);
  ctx.closePath();
  ctx.fill();
}

export async function generateInfographicPngBlob(
  filter: InfographicSectionId = 'all'
): Promise<Blob> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // ignore font loading timeout
    }
  }

  const sections: InfographicSection[] =
    filter === 'all'
      ? INFOGRAPHIC_SECTIONS
      : INFOGRAPHIC_SECTIONS.filter((s) => s.id === filter);

  // Measure canvas first
  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = CANVAS_WIDTH;
  measureCanvas.height = 100;
  const mctx = measureCanvas.getContext('2d');
  if (!mctx) throw new Error('ไม่สามารถสร้าง Canvas สำหรับส่งออกภาพได้');

  // Measure Header
  mctx.font = `700 21px ${FONT_BODY}`;
  const headerSubWrap = wrapThaiText(mctx, INFOGRAPHIC_HEADER.subtitle, CONTENT_WIDTH - 80, 30);
  const headerHeight = 148 + headerSubWrap.height + 54;

  // Measure 3-phase flow ribbon (when 'all')
  const flowStripHeight = filter === 'all' ? 116 : 0;

  // Measure Sections
  const measuredSections = sections.map((section) => {
    const steps = section.steps.map((step) => measureStepCard(mctx, step, CONTENT_WIDTH - 48));
    const stepsTotalH = steps.reduce(
      (sum, s, idx) => sum + s.cardHeight + (idx < steps.length - 1 ? 34 : 0),
      0
    );
    const sectionHeaderH = 104;
    const sectionBoxH = sectionHeaderH + 28 + stepsTotalH + 30;
    return {
      section,
      steps,
      sectionHeaderH,
      sectionBoxH,
    };
  });

  // Measure Quick Rules Grid (2x2)
  const ruleColW = (CONTENT_WIDTH - 24) / 2;
  mctx.font = `500 18px ${FONT_BODY}`;
  const ruleRowHeights = [0, 0];
  const measuredRules = INFOGRAPHIC_QUICK_RULES.map((rule, idx) => {
    const wrapped = wrapThaiText(mctx, rule.detail, ruleColW - 44, 26);
    const h = 76 + wrapped.height + 22;
    const rowIdx = Math.floor(idx / 2);
    ruleRowHeights[rowIdx] = Math.max(ruleRowHeights[rowIdx], h);
    return { rule, detailLines: wrapped.lines };
  });
  const rulesSectionH = 74 + ruleRowHeights[0] + 20 + ruleRowHeights[1] + 28;

  const footerH = 68;

  const totalHeight =
    OUTER_PAD +
    headerHeight +
    (flowStripHeight > 0 ? 28 + flowStripHeight : 0) +
    measuredSections.reduce((sum, ms) => sum + 36 + ms.sectionBoxH, 0) +
    36 +
    rulesSectionH +
    28 +
    footerH +
    OUTER_PAD;

  // Allocate final canvas
  const canvas = document.createElement('canvas');
  canvas.width = CANVAS_WIDTH;
  canvas.height = Math.ceil(totalHeight);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('ไม่สามารถเริ่มต้นตัววาดภาพ Infographic ได้');

  // Background paper
  ctx.fillStyle = '#FFFDF7';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle architectural dot grid on paper
  ctx.fillStyle = 'rgba(15, 23, 42, 0.05)';
  for (let gx = 28; gx < canvas.width; gx += 32) {
    for (let gy = 28; gy < canvas.height; gy += 32) {
      ctx.fillRect(gx, gy, 2, 2);
    }
  }

  let cursorY = OUTER_PAD;

  // 1. Official Masthead Banner
  drawBrutalBox(ctx, OUTER_PAD, cursorY, CONTENT_WIDTH, headerHeight, 24, '#FFE500', 8, 3);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';

  // Kicker strip
  drawBrutalBox(ctx, OUTER_PAD + 36, cursorY + 26, 460, 34, 8, '#0A0A0A', 0, 0);
  ctx.fillStyle = '#FFE500';
  ctx.font = `700 16px ${FONT_HEAD}`;
  ctx.fillText(INFOGRAPHIC_HEADER.kicker, OUTER_PAD + 52, cursorY + 33);

  // Filter label on top right
  const scopeTag =
    filter === 'all'
      ? 'ฉบับสมบูรณ์ · ครบ 3 ส่วน'
      : sections[0]?.shortTabLabel || 'คู่มือปฏิบัติงาน';
  ctx.font = `700 16px ${FONT_HEAD}`;
  const scopeW = ctx.measureText(scopeTag).width + 32;
  drawBrutalBox(
    ctx,
    OUTER_PAD + CONTENT_WIDTH - 36 - scopeW,
    cursorY + 26,
    scopeW,
    34,
    8,
    '#FFFFFF',
    0,
    2
  );
  ctx.fillStyle = '#0A0A0A';
  ctx.fillText(scopeTag, OUTER_PAD + CONTENT_WIDTH - 36 - scopeW + 16, cursorY + 33);

  // Main Headline
  ctx.fillStyle = '#0A0A0A';
  ctx.font = `800 38px ${FONT_HEAD}`;
  ctx.fillText(INFOGRAPHIC_HEADER.title, OUTER_PAD + 36, cursorY + 76);

  // Subtitle
  ctx.fillStyle = '#1E293B';
  ctx.font = `600 21px ${FONT_BODY}`;
  let subY = cursorY + 132;
  for (const line of headerSubWrap.lines) {
    ctx.fillText(line, OUTER_PAD + 36, subY);
    subY += 30;
  }

  // Operational Meta Bar at bottom of masthead
  const metaBarY = cursorY + headerHeight - 48;
  ctx.beginPath();
  ctx.moveTo(OUTER_PAD + 36, metaBarY - 8);
  ctx.lineTo(OUTER_PAD + CONTENT_WIDTH - 36, metaBarY - 8);
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#0A0A0A';
  ctx.stroke();

  ctx.fillStyle = '#0A0A0A';
  ctx.font = `700 17px ${FONT_BODY}`;
  ctx.fillText(INFOGRAPHIC_HEADER.metaLine, OUTER_PAD + 36, metaBarY + 4);

  cursorY += headerHeight;

  // 2. End-to-End 3-Phase Lifecycle Strip (only in full mode)
  if (filter === 'all') {
    cursorY += 28;
    const phaseGap = 36;
    const phaseW = (CONTENT_WIDTH - phaseGap * 2) / 3;
    const phases = [
      {
        num: '01',
        label: 'บันทึกข้อมูล 4 ขั้นตอน',
        desc: 'เอกสาร · นายจ้าง · แรงงาน · สำนักงาน',
        bg: '#6EE7B7',
      },
      {
        num: '02',
        label: 'แจ้งแก้ไขผ่าน JEABNAKUB',
        desc: 'เลขแรงงาน 13 หลัก · จุดผิด-จุดแก้ชัดเจน',
        bg: '#BFDBFE',
      },
      {
        num: '03',
        label: 'แอดมินตรวจสอบ & ปิดงาน',
        desc: 'ส่งหมายเหตุ · แก้ไขแล้ว · ซิงค์ชีตอัตโนมัติ',
        bg: '#E9D5FF',
      },
    ];

    phases.forEach((p, idx) => {
      const px = OUTER_PAD + idx * (phaseW + phaseGap);
      drawBrutalBox(ctx, px, cursorY, phaseW, flowStripHeight, 16, p.bg, 5, 2.5);

      drawBrutalBox(ctx, px + 18, cursorY + 20, 48, 44, 10, '#0A0A0A', 0, 0);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `800 20px ${FONT_HEAD}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(p.num, px + 42, cursorY + 43);

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#0A0A0A';
      ctx.font = `800 22px ${FONT_HEAD}`;
      ctx.fillText(p.label, px + 78, cursorY + 20);

      ctx.fillStyle = '#1E293B';
      ctx.font = `600 17px ${FONT_BODY}`;
      ctx.fillText(p.desc, px + 78, cursorY + 54);

      if (idx < phases.length - 1) {
        // Arrow between boxes
        const ax = px + phaseW + 8;
        const ay = cursorY + flowStripHeight / 2;
        ctx.strokeStyle = '#0A0A0A';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(ax + 18, ay);
        ctx.stroke();

        ctx.fillStyle = '#0A0A0A';
        ctx.beginPath();
        ctx.moveTo(ax + 14, ay - 7);
        ctx.lineTo(ax + 24, ay);
        ctx.lineTo(ax + 14, ay + 7);
        ctx.closePath();
        ctx.fill();
      }
    });

    cursorY += flowStripHeight;
  }

  // 3. Detailed Sections
  for (const ms of measuredSections) {
    cursorY += 36;
    const { section, steps, sectionHeaderH, sectionBoxH } = ms;

    // Outer Section Container
    drawBrutalBox(ctx, OUTER_PAD, cursorY, CONTENT_WIDTH, sectionBoxH, 24, section.softBg, 7, 3);

    // Section Top Header Band
    ctx.save();
    drawRoundedRect(ctx, OUTER_PAD, cursorY, CONTENT_WIDTH, sectionHeaderH, 24);
    ctx.fillStyle = section.accentBg;
    ctx.fill();
    // Square off bottom corners of header band
    ctx.fillRect(OUTER_PAD + 2, cursorY + sectionHeaderH - 24, CONTENT_WIDTH - 4, 24);
    ctx.restore();

    // Redraw outer border for crispness
    drawRoundedRect(ctx, OUTER_PAD, cursorY, CONTENT_WIDTH, sectionBoxH, 24);
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#0A0A0A';
    ctx.stroke();

    // Header bottom divider
    ctx.beginPath();
    ctx.moveTo(OUTER_PAD, cursorY + sectionHeaderH);
    ctx.lineTo(OUTER_PAD + CONTENT_WIDTH, cursorY + sectionHeaderH);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#0A0A0A';
    ctx.stroke();

    // Section index tag + title
    drawBrutalBox(ctx, OUTER_PAD + 24, cursorY + 22, 126, 56, 12, '#0A0A0A', 0, 0);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `800 21px ${FONT_HEAD}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(section.indexLabel, OUTER_PAD + 87, cursorY + 51);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#0A0A0A';
    ctx.font = `800 28px ${FONT_HEAD}`;
    ctx.fillText(section.title, OUTER_PAD + 168, cursorY + 20);

    ctx.fillStyle = '#1E293B';
    ctx.font = `600 18px ${FONT_BODY}`;
    ctx.fillText(
      `${section.subtitle}  ·  ผู้ใช้งาน: ${section.audience}`,
      OUTER_PAD + 168,
      cursorY + 58
    );

    // Draw steps inside section
    let stepY = cursorY + sectionHeaderH + 28;
    const stepX = OUTER_PAD + 24;
    const stepW = CONTENT_WIDTH - 48;

    steps.forEach((measuredStep, idx) => {
      drawStepCard(ctx, measuredStep, stepX, stepY, stepW, section.accentBg);
      stepY += measuredStep.cardHeight;

      if (idx < steps.length - 1) {
        drawFlowConnector(ctx, stepX + stepW / 2, stepY + 3);
        stepY += 34;
      }
    });

    cursorY += sectionBoxH;
  }

  // 4. Quick Rules Reference Grid
  cursorY += 36;
  drawBrutalBox(ctx, OUTER_PAD, cursorY, CONTENT_WIDTH, rulesSectionH, 22, '#FFFFFF', 7, 3);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#0A0A0A';
  ctx.font = `800 25px ${FONT_HEAD}`;
  ctx.fillText('สรุป 4 ข้อควรจำสำคัญในการปฏิบัติงาน', OUTER_PAD + 28, cursorY + 24);

  let ry = cursorY + 72;
  for (let row = 0; row < 2; row++) {
    const rowH = ruleRowHeights[row];
    for (let col = 0; col < 2; col++) {
      const idx = row * 2 + col;
      const item = measuredRules[idx];
      if (!item) continue;
      const rx = OUTER_PAD + 24 + col * (ruleColW + 24);
      const cardW = ruleColW - 24;

      drawBrutalBox(ctx, rx, ry, cardW, rowH, 14, '#FFFDF7', 4, 2);

      // Code tag
      drawBrutalBox(ctx, rx + 18, ry + 16, 76, 30, 6, item.rule.accentBg, 0, 2);
      ctx.fillStyle = '#0A0A0A';
      ctx.font = `800 15px ${FONT_HEAD}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(item.rule.code, rx + 56, ry + 32);

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#0A0A0A';
      ctx.font = `700 20px ${FONT_HEAD}`;
      ctx.fillText(item.rule.title, rx + 106, ry + 19);

      ctx.fillStyle = '#334155';
      ctx.font = `500 18px ${FONT_BODY}`;
      let dy = ry + 62;
      for (const line of item.detailLines) {
        ctx.fillText(line, rx + 18, dy);
        dy += 26;
      }
    }
    ry += rowH + 20;
  }

  cursorY += rulesSectionH + 28;

  // 5. Institutional Footer
  drawBrutalBox(ctx, OUTER_PAD, cursorY, CONTENT_WIDTH, footerH, 16, '#0A0A0A', 0, 0);
  ctx.fillStyle = '#FFE500';
  ctx.font = `700 18px ${FONT_HEAD}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(
    'ระบบบันทึกข้อมูลเงินหลักประกัน · กรมการจัดหางาน (คู่มือรูปแบบ Infographic)',
    OUTER_PAD + 28,
    cursorY + footerH / 2
  );

  const dateStr = new Date().toLocaleDateString('th-TH', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  ctx.fillStyle = '#E2E8F0';
  ctx.font = `500 16px ${FONT_BODY}`;
  ctx.textAlign = 'right';
  ctx.fillText(`จัดทำเมื่อ ${dateStr}`, OUTER_PAD + CONTENT_WIDTH - 28, cursorY + footerH / 2);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('ไม่สามารถแปลงภาพ Infographic เป็นไฟล์ PNG ได้'));
      },
      'image/png',
      1.0
    );
  });
}

export async function downloadInfographicPng(filter: InfographicSectionId = 'all'): Promise<string> {
  const blob = await generateInfographicPngBlob(filter);
  const url = URL.createObjectURL(blob);

  const suffixMap: Record<InfographicSectionId, string> = {
    all: 'ครบ3ส่วน',
    record: 'ส่วนที่1_บันทึกข้อมูล',
    correction: 'ส่วนที่2_แจ้งแก้ไข_JEABNAKUB',
    admin: 'ส่วนที่3_ฝั่งแอดมิน',
  };

  const filename = `คู่มือระบบเงินหลักประกัน_Infographic_${suffixMap[filter]}.png`;
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);

  return filename;
}
