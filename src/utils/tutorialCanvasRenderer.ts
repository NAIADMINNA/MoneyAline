import { TutorialScene } from '../data/tutorialScenes';

export const VIDEO_WIDTH = 1280;
export const VIDEO_HEIGHT = 720;

const FONT_TH = '"Sarabun", "Noto Sans Thai", "Prompt", system-ui, -apple-system, sans-serif';
const FONT_MONO = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp01(t);
}

function typedText(fullText: string, progress: number, startP: number, endP: number): string {
  if (progress <= startP) return '';
  if (progress >= endP) return fullText;
  const ratio = (progress - startP) / Math.max(0.001, endP - startP);
  const count = Math.floor(fullText.length * clamp01(ratio));
  return fullText.slice(0, count);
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

function drawNeoBox(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  opts: {
    fill?: string;
    radius?: number;
    borderWidth?: number;
    shadow?: number;
    borderColor?: string;
  } = {}
) {
  const {
    fill = '#FFFFFF',
    radius = 14,
    borderWidth = 3,
    shadow = 5,
    borderColor = '#000000',
  } = opts;

  if (shadow > 0) {
    ctx.fillStyle = '#000000';
    drawRoundedRect(ctx, x + shadow, y + shadow, w, h, radius);
    ctx.fill();
  }

  ctx.fillStyle = fill;
  drawRoundedRect(ctx, x, y, w, h, radius);
  ctx.fill();

  if (borderWidth > 0) {
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = borderWidth;
    drawRoundedRect(ctx, x, y, w, h, radius);
    ctx.stroke();
  }
}

function drawField(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  value: string,
  opts: { focused?: boolean; placeholder?: string; mono?: boolean; badge?: string } = {}
) {
  ctx.fillStyle = '#111827';
  ctx.font = `800 17px ${FONT_TH}`;
  ctx.fillText(label, x, y - 9);

  if (opts.badge) {
    ctx.font = `800 14px ${FONT_TH}`;
    const bw = ctx.measureText(opts.badge).width + 18;
    drawNeoBox(ctx, x + w - bw, y - 27, bw, 22, {
      fill: '#D1FAE5',
      radius: 6,
      borderWidth: 2,
      shadow: 0,
    });
    ctx.fillStyle = '#065F46';
    ctx.fillText(opts.badge, x + w - bw + 9, y - 11);
  }

  drawNeoBox(ctx, x, y, w, h, {
    fill: opts.focused ? '#FFFBEB' : '#FFFFFF',
    radius: 10,
    borderWidth: opts.focused ? 3.5 : 2.5,
    shadow: opts.focused ? 4 : 2,
    borderColor: opts.focused ? '#000000' : '#1F2937',
  });

  if (value) {
    ctx.fillStyle = '#000000';
    ctx.font = `${opts.mono ? '800 18px ' + FONT_MONO : '700 18px ' + FONT_TH}`;
    ctx.fillText(value, x + 14, y + h / 2 + 6, w - 28);
  } else if (opts.placeholder) {
    ctx.fillStyle = '#94A3B8';
    ctx.font = `600 17px ${FONT_TH}`;
    ctx.fillText(opts.placeholder, x + 14, y + h / 2 + 6, w - 28);
  }
}

function drawButton(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  fill: string,
  pressed = false
) {
  const offset = pressed ? 3 : 0;
  drawNeoBox(ctx, x + offset, y + offset, w, h, {
    fill,
    radius: 10,
    borderWidth: 3,
    shadow: pressed ? 1 : 4,
  });
  ctx.fillStyle = '#000000';
  ctx.font = `800 18px ${FONT_TH}`;
  const tw = ctx.measureText(label).width;
  ctx.fillText(label, x + offset + (w - tw) / 2, y + offset + h / 2 + 6);
}

function drawCallout(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  fill = '#FFE500'
) {
  ctx.font = `800 16px ${FONT_TH}`;
  const tw = ctx.measureText(text).width;
  const w = tw + 26;
  const h = 34;
  drawNeoBox(ctx, x, y, w, h, { fill, radius: 8, borderWidth: 2.5, shadow: 3 });
  ctx.fillStyle = '#000000';
  ctx.fillText(text, x + 13, y + 22);
}

function drawCursor(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  clickPulse = 0 // 0..1 when clicking
) {
  if (clickPulse > 0 && clickPulse < 1) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, 8 + clickPulse * 28, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(239, 68, 68, ${1 - clickPulse})`;
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.restore();
  }

  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, 28);
  ctx.lineTo(7, 21);
  ctx.lineTo(13, 33);
  ctx.lineTo(18, 30);
  ctx.lineTo(12, 18);
  ctx.lineTo(22, 18);
  ctx.closePath();
  ctx.fillStyle = '#000000';
  ctx.fill();
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.restore();
}

function drawRobotIcon(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  const s = size / 64;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  // antenna
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(32, 6);
  ctx.lineTo(32, 16);
  ctx.stroke();
  ctx.fillStyle = '#FF6B6B';
  ctx.beginPath();
  ctx.arc(32, 7, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // head
  drawNeoBox(ctx, 11, 15, 42, 32, { fill: '#6EE7B7', radius: 8, borderWidth: 3.5, shadow: 0 });
  // visor
  drawNeoBox(ctx, 16, 20, 32, 15, { fill: '#000000', radius: 5, borderWidth: 0, shadow: 0 });
  // eyes
  ctx.fillStyle = '#FFE500';
  ctx.beginPath();
  ctx.arc(25, 27.5, 3.5, 0, Math.PI * 2);
  ctx.arc(39, 27.5, 3.5, 0, Math.PI * 2);
  ctx.fill();
  // mouth
  drawNeoBox(ctx, 23, 38, 18, 5, { fill: '#FFFFFF', radius: 2, borderWidth: 2, shadow: 0 });
  ctx.restore();
}

function drawAppTopChrome(ctx: CanvasRenderingContext2D, activeNav: 'form' | 'ledger' | 'stats', adminHighlight = false) {
  // Subtle cream grid canvas background
  ctx.fillStyle = '#FFFDF7';
  ctx.fillRect(0, 0, VIDEO_WIDTH, VIDEO_HEIGHT);

  ctx.strokeStyle = 'rgba(0,0,0,0.045)';
  ctx.lineWidth = 1;
  for (let gx = 0; gx < VIDEO_WIDTH; gx += 32) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, VIDEO_HEIGHT);
    ctx.stroke();
  }
  for (let gy = 0; gy < VIDEO_HEIGHT; gy += 32) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(VIDEO_WIDTH, gy);
    ctx.stroke();
  }

  // Top Header Bar of the simulated app
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, VIDEO_WIDTH, 72);
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 70, VIDEO_WIDTH, 3);

  // Brand emblem
  drawNeoBox(ctx, 28, 14, 44, 44, { fill: '#FFE500', radius: 10, borderWidth: 2.5, shadow: 3 });
  ctx.fillStyle = '#000000';
  ctx.font = `900 18px ${FONT_TH}`;
  ctx.fillText('DOE', 33, 42);

  ctx.fillStyle = '#000000';
  ctx.font = `900 20px ${FONT_TH}`;
  ctx.fillText('ระบบรับเงินหลักประกันแรงงานต่างด้าว', 86, 35);
  ctx.fillStyle = '#475569';
  ctx.font = `700 13px ${FONT_TH}`;
  ctx.fillText('กรมการจัดหางาน · กองทุนเพื่อการบริหารจัดการการทำงานของคนต่างด้าว', 86, 55);

  // Nav pills
  const navItems: Array<{ id: 'form' | 'ledger' | 'stats'; label: string; x: number; w: number }> = [
    { id: 'form', label: 'บันทึกคำขอ', x: 645, w: 124 },
    { id: 'ledger', label: 'ทะเบียนรายการ', x: 779, w: 142 },
    { id: 'stats', label: 'สถิติภาพรวม', x: 931, w: 126 },
  ];
  for (const nav of navItems) {
    drawNeoBox(ctx, nav.x, 18, nav.w, 36, {
      fill: activeNav === nav.id ? '#FFE500' : '#FFFFFF',
      radius: 8,
      borderWidth: 2.5,
      shadow: activeNav === nav.id ? 3 : 0,
    });
    ctx.fillStyle = '#000000';
    ctx.font = `800 15px ${FONT_TH}`;
    const tw = ctx.measureText(nav.label).width;
    ctx.fillText(nav.label, nav.x + (nav.w - tw) / 2, 41);
  }

  // ผู้พัฒนาระบบ button
  drawNeoBox(ctx, 1085, 18, 162, 36, {
    fill: adminHighlight ? '#FFE500' : '#E9D5FF',
    radius: 8,
    borderWidth: 2.5,
    shadow: adminHighlight ? 4 : 3,
  });
  ctx.fillStyle = '#000000';
  ctx.font = `800 15px ${FONT_TH}`;
  ctx.fillText('⚙ ผู้พัฒนาระบบ', 1106, 41);
}

function drawChapterBadgeAndSubtitle(
  ctx: CanvasRenderingContext2D,
  scene: TutorialScene,
  sceneIndex: number,
  totalScenes: number,
  progress: number
) {
  // Top-left floating chapter & step strip right under app header
  const badgeFill =
    scene.chapter === 'record'
      ? '#6EE7B7'
      : scene.chapter === 'correction'
      ? '#60A5FA'
      : '#E9D5FF';

  drawNeoBox(ctx, 28, 86, 450, 36, {
    fill: badgeFill,
    radius: 8,
    borderWidth: 2.5,
    shadow: 3,
  });
  ctx.fillStyle = '#000000';
  ctx.font = `900 15px ${FONT_TH}`;
  ctx.fillText(
    `${scene.chapterLabel}  ·  ขั้นที่ ${scene.stepNumber}`,
    42,
    109
  );

  // Scene counter on top right
  const counterText = `ซีน ${sceneIndex + 1} / ${totalScenes}`;
  ctx.font = `900 15px ${FONT_TH}`;
  const cw = ctx.measureText(counterText).width + 28;
  drawNeoBox(ctx, VIDEO_WIDTH - 28 - cw, 86, cw, 36, {
    fill: '#FFFFFF',
    radius: 8,
    borderWidth: 2.5,
    shadow: 3,
  });
  ctx.fillStyle = '#000000';
  ctx.fillText(counterText, VIDEO_WIDTH - 28 - cw + 14, 109);

  // Bottom cinema-grade high-contrast subtitle bar
  const barY = VIDEO_HEIGHT - 96;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.94)';
  ctx.fillRect(0, barY, VIDEO_WIDTH, 96);

  // Scene progress bar along top edge of subtitle strip
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.fillRect(0, barY, VIDEO_WIDTH, 5);
  ctx.fillStyle = '#FFE500';
  ctx.fillRect(0, barY, VIDEO_WIDTH * clamp01(progress), 5);

  // Title + Subtitle
  ctx.fillStyle = '#FFE500';
  ctx.font = `900 20px ${FONT_TH}`;
  ctx.fillText(`${scene.stepNumber}. ${scene.title}`, 32, barY + 38);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = `600 18px ${FONT_TH}`;
  ctx.fillText(scene.subtitle, 32, barY + 70, VIDEO_WIDTH - 64);
}

/**
 * Renders one frame of the 1280x720 HD interactive video tutorial onto the provided canvas context.
 */
export function renderTutorialFrame(
  ctx: CanvasRenderingContext2D,
  scene: TutorialScene,
  sceneIndex: number,
  totalScenes: number,
  progress: number // 0..1 within current scene
) {
  const p = clamp01(progress);

  // Base chrome
  const activeNav: 'form' | 'ledger' | 'stats' =
    scene.id === 'record_ledger_stats' ? 'stats' : 'form';
  const adminHighlight = scene.chapter === 'admin';
  drawAppTopChrome(ctx, activeNav, adminHighlight);

  // Main stage area: y = 136..608
  switch (scene.id) {
    case 'record_doc_receipt': {
      drawNeoBox(ctx, 120, 144, 1040, 444, { fill: '#FFFFFF', radius: 16, shadow: 7 });
      ctx.fillStyle = '#000000';
      ctx.font = `900 22px ${FONT_TH}`;
      ctx.fillText('1. ข้อมูลเอกสารและหลักฐาน', 156, 186);

      const reqVal = typedText('69100012345678', p, 0.06, 0.34);
      const bookVal = typedText('045', p, 0.36, 0.5);
      const numVal = typedText('000892', p, 0.52, 0.68);
      const dateVal = p > 0.76 ? '14/12/2569' : '';

      // Full-width Request Number field
      drawField(ctx, 156, 234, 964, 52, 'เลขที่คำขอ (Request No.) *  (หากมีหลายเลขคำขอ ให้พิมพ์คั่นด้วย ,)', reqVal, {
        focused: p < 0.35,
        mono: true,
        placeholder: 'เช่น 69100012345678',
        badge: reqVal.length === 14 ? '✓ รูปแบบถูกต้อง' : undefined,
      });

      // Row 2: เล่มที่ใบเสร็จ + เลขที่ใบเสร็จ + วันที่ชำระเงิน
      drawField(ctx, 156, 336, 290, 52, 'เล่มที่ใบเสร็จ *', bookVal, {
        focused: p >= 0.35 && p < 0.51,
        mono: true,
        placeholder: 'เช่น 045',
      });
      drawField(ctx, 470, 336, 310, 52, 'เลขที่ใบเสร็จ *', numVal, {
        focused: p >= 0.51 && p < 0.7,
        mono: true,
        placeholder: 'เช่น 000892',
      });
      drawField(ctx, 804, 336, 316, 52, 'วันที่ชำระเงิน *', dateVal, {
        focused: p >= 0.7,
        mono: true,
        placeholder: 'วว/ดด/ปปปป',
        badge: dateVal ? '✓ พ.ศ.' : undefined,
      });

      // Helper info box (mirrors DepositForm multi-request note)
      drawNeoBox(ctx, 156, 424, 964, 124, { fill: '#FFFBEB', radius: 12, borderWidth: 2.5, shadow: 3 });
      ctx.fillStyle = '#000000';
      ctx.font = `900 17px ${FONT_TH}`;
      ctx.fillText('คำแนะนำส่วนที่ 1: ขั้นตอนนี้กรอกเฉพาะเลขที่คำขอ ใบเสร็จรับเงิน และวันที่ชำระเงินเท่านั้น', 180, 460);
      ctx.fillStyle = '#334155';
      ctx.font = `700 15px ${FONT_TH}`;
      ctx.fillText('• กรณีมีหลายเลขคำขอต่อใบเสร็จเดียวกัน พิมพ์คั่นด้วยเครื่องหมายจุลภาค (,) ได้เลย', 180, 492);
      ctx.fillText('• ส่วนชื่อสำนักงานจัดหางานที่รับคำขอ จะเลือกในขั้นตอนที่ 4 (ข้อมูลเจ้าหน้าที่ผู้รับเงิน)', 180, 522);

      const cx =
        p < 0.35
          ? lerp(260, 540, easeInOutCubic(p / 0.35))
          : p < 0.7
          ? lerp(280, 620, easeInOutCubic((p - 0.35) / 0.35))
          : lerp(620, 940, easeInOutCubic((p - 0.7) / 0.2));
      const cy = p < 0.35 ? 260 : 362;
      drawCursor(ctx, cx, cy, p > 0.74 && p < 0.84 ? (p - 0.74) / 0.1 : 0);
      break;
    }

    case 'record_employer_info': {
      drawNeoBox(ctx, 120, 144, 1040, 444, { fill: '#FFFFFF', radius: 16, shadow: 7 });
      ctx.fillStyle = '#000000';
      ctx.font = `900 22px ${FONT_TH}`;
      ctx.fillText('2. ข้อมูลนายจ้าง / สถานประกอบการ', 156, 186);

      // Employer type toggle
      ctx.fillStyle = '#111827';
      ctx.font = `800 17px ${FONT_TH}`;
      ctx.fillText('ประเภทนายจ้าง *', 156, 232);
      drawButton(ctx, 156, 246, 260, 50, '✓ นิติบุคคล / บริษัท', p > 0.14 ? '#FFE500' : '#FFFFFF', p > 0.12 && p < 0.2);
      drawButton(ctx, 434, 246, 260, 50, 'บุคคลธรรมดา', '#FFFFFF');

      const empVal = typedText('บริษัท ตัวอย่างอุตสาหกรรม จำกัด', p, 0.25, 0.62);
      const taxVal = typedText('0-1055-64012-34-5', p, 0.64, 0.9);

      drawField(ctx, 156, 352, 600, 54, 'ชื่อนายจ้าง / สถานประกอบการ *', empVal, {
        focused: p >= 0.24 && p < 0.63,
        placeholder: 'ระบุชื่อบริษัท ห้างหุ้นส่วน หรือชื่อ-นามสกุลนายจ้าง',
      });
      drawField(ctx, 776, 352, 344, 54, 'เลขทะเบียนนิติบุคคล / บัตร ปชช. *', taxVal, {
        focused: p >= 0.63,
        mono: true,
        badge: taxVal.length >= 17 ? '✓ ครบ 13 หลัก' : undefined,
      });

      if (p > 0.85) {
        drawCallout(ctx, 156, 444, '✓ กรอกข้อมูลนายจ้างครบถ้วน พร้อมไปส่วนที่ 3 เพิ่มรายชื่อแรงงานต่างด้าว', '#6EE7B7');
      }

      const cx = p < 0.25 ? 280 : lerp(280, 880, easeInOutCubic((p - 0.25) / 0.55));
      const cy = p < 0.25 ? 270 : lerp(270, 380, easeInOutCubic((p - 0.25) / 0.55));
      drawCursor(ctx, cx, cy, p > 0.12 && p < 0.22 ? (p - 0.12) / 0.1 : 0);
      break;
    }

    case 'record_workers_multi': {
      drawNeoBox(ctx, 100, 142, 1080, 448, { fill: '#FFFFFF', radius: 16, shadow: 7 });
      ctx.fillStyle = '#000000';
      ctx.font = `900 21px ${FONT_TH}`;
      ctx.fillText('3. รายการคนต่างด้าว & ยอดเงิน (เพิ่มได้หลายคน — บันทึกแยก 1 แถวต่อคน)', 136, 184);

      drawButton(ctx, 940, 156, 210, 40, '+ เพิ่มแรงงานต่างด้าว', '#6EE7B7', p > 0.44 && p < 0.52);

      // Worker 1 card
      drawNeoBox(ctx, 136, 214, 1014, 118, { fill: '#FFFDF7', radius: 12, borderWidth: 2.5, shadow: 3 });
      ctx.fillStyle = '#000000';
      ctx.font = `900 16px ${FONT_TH}`;
      ctx.fillText('แรงงานคนที่ 1', 156, 240);
      drawField(ctx, 156, 266, 270, 46, 'เลขประจำตัว 13 หลัก', typedText('0-0112-89001-23-4', p, 0.05, 0.25), { mono: true });
      drawField(ctx, 444, 266, 330, 46, 'ชื่อ-นามสกุลคนต่างด้าว', typedText('MR. KYAW MIN HTET', p, 0.15, 0.38));
      drawField(ctx, 792, 266, 336, 46, 'สัญชาติ / ประเภท', 'เมียนมา · MOU (2 ปีแรก)');

      // Worker 2 card appears after clicking "+ เพิ่มแรงงานต่างด้าว"
      if (p > 0.5) {
        const appear = easeInOutCubic((p - 0.5) / 0.15);
        ctx.save();
        ctx.globalAlpha = appear;
        drawNeoBox(ctx, 136, 350, 1014, 118, { fill: '#F0FDF4', radius: 12, borderWidth: 2.5, shadow: 3 });
        ctx.fillStyle = '#065F46';
        ctx.font = `900 16px ${FONT_TH}`;
        ctx.fillText('แรงงานคนที่ 2 (เพิ่มใหม่)', 156, 376);
        drawField(ctx, 156, 402, 270, 46, 'เลขประจำตัว 13 หลัก', typedText('0-0112-89005-67-8', p, 0.56, 0.78), { mono: true, focused: p > 0.56 && p < 0.78 });
        drawField(ctx, 444, 402, 330, 46, 'ชื่อ-นามสกุลคนต่างด้าว', typedText('MS. SU MYAT NOE', p, 0.72, 0.92), { focused: p >= 0.72 });
        drawField(ctx, 792, 402, 336, 46, 'สัญชาติ / ประเภท', 'เมียนมา · MOU (2 ปีแรก)');
        ctx.restore();
      }

      // Live Total Summary strip
      const count = p > 0.5 ? 2 : 1;
      const total = count * 1000;
      drawNeoBox(ctx, 136, 492, 1014, 72, { fill: '#FFE500', radius: 12, borderWidth: 3, shadow: 4 });
      ctx.fillStyle = '#000000';
      ctx.font = `900 20px ${FONT_TH}`;
      ctx.fillText(`จำนวนแรงงานรวม: ${count} คน   ×   1,000 บาท   =   ${total.toLocaleString()} บาท`, 166, 535);
      ctx.font = `800 17px ${FONT_TH}`;
      ctx.fillText(count === 2 ? '(สองพันบาทถ้วน)' : '(หนึ่งพันบาทถ้วน)', 890, 535);

      const cx = lerp(600, 1040, easeInOutCubic((p - 0.28) / 0.18));
      const cy = lerp(290, 176, easeInOutCubic((p - 0.28) / 0.18));
      drawCursor(ctx, cx, cy, p > 0.45 && p < 0.54 ? (p - 0.45) / 0.09 : 0);
      break;
    }

    case 'record_officer_office': {
      drawNeoBox(ctx, 110, 144, 1060, 446, { fill: '#FFFFFF', radius: 16, shadow: 7 });
      ctx.fillStyle = '#000000';
      ctx.font = `900 21px ${FONT_TH}`;
      ctx.fillText('4. ข้อมูลเจ้าหน้าที่ผู้รับเงิน / สำนักงานจัดหางานที่รับคำขอ', 146, 186);

      // Row 1: ชื่อเจ้าหน้าที่ + ตำแหน่ง (พิมพ์ค้นหา)
      drawField(ctx, 146, 232, 430, 50, 'เจ้าหน้าที่ผู้รับเงิน *', 'นางสาวสมหญิง ใจดี');
      const posTyped = typedText('นักวิชาการ', p, 0.06, 0.24);
      const posVal = p > 0.36 ? 'นักวิชาการแรงงานชำนาญการ' : posTyped;
      drawField(ctx, 600, 232, 534, 50, 'ตำแหน่ง (พิมพ์ค้นหาได้ทันที · เรียง ก–ฮ) *', posVal, {
        focused: p < 0.38,
        placeholder: 'พิมพ์ค้นหาตำแหน่ง...',
        badge: p > 0.36 ? '✓ เลือกแล้ว' : 'เรียง ก–ฮ',
      });

      // Row 2: สำนักงานจัดหางานที่รับคำขอ (Highlight of Step 4!)
      const officeVal = p > 0.78 ? 'สำนักงานจัดหางานจังหวัดชลบุรี' : 'เลือกสำนักงานจัดหางานที่รับคำขอ...';
      drawField(ctx, 146, 336, 988, 52, 'สำนักงานจัดหางานที่รับคำขอ *  (กทม. พื้นที่ 1–10 และจังหวัดทั่วประเทศ 76 จังหวัด)', officeVal, {
        focused: p >= 0.42,
        badge: p > 0.78 ? '✓ จำสำนักงานให้อัตโนมัติ' : 'เลือกในขั้นตอนนี้',
      });

      // Animated dropdown for position (early) OR employment office (second half)
      if (p > 0.1 && p < 0.4) {
        drawNeoBox(ctx, 600, 290, 534, 146, { fill: '#FFFFFF', radius: 12, shadow: 5 });
        const matches = [
          'นักวิชาการแรงงาน',
          'นักวิชาการแรงงานชำนาญการ',
          'นักวิชาการแรงงานปฏิบัติการ',
        ];
        matches.forEach((m, i) => {
          const my = 300 + i * 44;
          const active = i === 1 && p > 0.26;
          if (active) {
            ctx.fillStyle = '#FEF08A';
            drawRoundedRect(ctx, 610, my, 514, 36, 8);
            ctx.fill();
          }
          ctx.fillStyle = '#000000';
          ctx.font = `${active ? '900' : '600'} 16px ${FONT_TH}`;
          ctx.fillText(m, 626, my + 24);
        });
      } else if (p >= 0.46 && p < 0.84) {
        drawNeoBox(ctx, 146, 396, 988, 174, { fill: '#FFFFFF', radius: 12, shadow: 5 });
        const offices = [
          'สำนักงานจัดหางานกรุงเทพมหานครพื้นที่ 1',
          'สำนักงานจัดหางานจังหวัดชลบุรี',
          'สำนักงานจัดหางานจังหวัดปทุมธานี',
          'สำนักงานจัดหางานจังหวัดเชียงใหม่',
        ];
        offices.forEach((off, idx) => {
          const itemY = 406 + idx * 40;
          const selected = idx === 1 && p > 0.64;
          if (selected) {
            ctx.fillStyle = '#D1FAE5';
            drawRoundedRect(ctx, 156, itemY, 968, 34, 8);
            ctx.fill();
          }
          ctx.fillStyle = '#000000';
          ctx.font = `${selected ? '900' : '600'} 16px ${FONT_TH}`;
          ctx.fillText(off, 172, itemY + 23);
        });
      } else if (p >= 0.84) {
        drawCallout(ctx, 146, 416, '✓ เลือกตำแหน่งและสำนักงานจัดหางานครบเรียบร้อย พร้อมกดบันทึกคำขอ!', '#6EE7B7');
      }

      const cx =
        p < 0.42
          ? lerp(780, 780, easeInOutCubic(p / 0.42))
          : lerp(780, 420, easeInOutCubic((p - 0.42) / 0.35));
      const cy =
        p < 0.42
          ? lerp(258, 362, easeInOutCubic(p / 0.42))
          : lerp(362, 462, easeInOutCubic((p - 0.42) / 0.35));
      const click =
        (p > 0.32 && p < 0.4 ? (p - 0.32) / 0.08 : 0) ||
        (p > 0.74 && p < 0.82 ? (p - 0.74) / 0.08 : 0);
      drawCursor(ctx, cx, cy, click);
      break;
    }

    case 'record_save_batch': {
      drawNeoBox(ctx, 110, 148, 1060, 434, { fill: '#FFFFFF', radius: 16, shadow: 7 });
      ctx.fillStyle = '#000000';
      ctx.font = `900 22px ${FONT_TH}`;
      ctx.fillText('บันทึกข้อมูลแบบชุดเดียว (Batch) + ตรวจสอบผลจริง + กันข้อมูลซ้ำ', 146, 192);

      // Left box: App Submit button
      drawNeoBox(ctx, 146, 228, 310, 290, { fill: '#FFFDF7', radius: 14, shadow: 4 });
      ctx.fillStyle = '#000000';
      ctx.font = `800 17px ${FONT_TH}`;
      ctx.fillText('เครื่องเจ้าหน้าที่ (พร้อมกันหลายเครื่อง)', 164, 264);
      ctx.fillStyle = '#475569';
      ctx.font = `700 15px ${FONT_TH}`;
      ctx.fillText('• แรงงาน 2 คน (รวม 2,000 บาท)', 166, 298);
      ctx.fillText('• แนบรหัส batchId กันบันทึกซ้ำ', 166, 326);
      ctx.fillText('• คิวส่งซ้ำอัตโนมัติหากเน็ตหลุด', 166, 354);

      drawButton(ctx, 168, 434, 266, 54, '💾 บันทึกคำขอลง Sheet', '#6EE7B7', p > 0.22 && p < 0.34);

      // Animated data packet traveling from App -> Google Sheet
      const travel = easeInOutCubic((p - 0.3) / 0.35);
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 4;
      ctx.setLineDash([10, 8]);
      ctx.beginPath();
      ctx.moveTo(466, 370);
      ctx.lineTo(720, 370);
      ctx.stroke();
      ctx.setLineDash([]);

      if (p > 0.3 && p < 0.72) {
        const px = lerp(472, 650, travel);
        drawNeoBox(ctx, px, 342, 130, 56, { fill: '#FFE500', radius: 10, shadow: 3 });
        ctx.fillStyle = '#000000';
        ctx.font = `900 14px ${FONT_MONO}`;
        ctx.fillText('BATCH x2', px + 24, 376);
      }

      // Right box: Google Sheet
      drawNeoBox(ctx, 730, 228, 404, 290, { fill: '#ECFDF5', radius: 14, shadow: 4 });
      ctx.fillStyle = '#065F46';
      ctx.font = `900 19px ${FONT_TH}`;
      ctx.fillText('📊 Google Sheet (LockService)', 754, 264);

      // Mini table
      drawNeoBox(ctx, 750, 284, 364, 36, { fill: '#065F46', radius: 6, borderWidth: 0, shadow: 0 });
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `800 13px ${FONT_TH}`;
      ctx.fillText('ลำดับ   เลขคำขอ            ชื่อแรงงาน             จำนวนเงิน', 762, 307);

      if (p > 0.65) {
        const rows = [
          ['101', '69100012345678', 'MR. KYAW MIN', '1,000'],
          ['102', '69100012345678', 'MS. SU MYAT', '1,000'],
        ];
        rows.forEach((r, idx) => {
          const ry = 328 + idx * 42;
          drawNeoBox(ctx, 750, ry, 364, 36, { fill: '#FFFFFF', radius: 6, borderWidth: 2, shadow: 0 });
          ctx.fillStyle = '#000000';
          ctx.font = `700 13px ${FONT_MONO}`;
          ctx.fillText(`${r[0]}   ${r[1]}   ${r[2]}   ${r[3]}`, 760, ry + 23);
        });
        drawCallout(ctx, 754, 444, '✓ ยืนยันบันทึกครบ 2/2 แถว ไม่มีตกหล่น!', '#FFE500');
      }

      drawCursor(ctx, 300, 460, p > 0.24 && p < 0.34 ? (p - 0.24) / 0.1 : 0);
      break;
    }

    case 'record_ledger_stats': {
      // KPI Cards
      const kpis = [
        { label: 'รายการคำขอทั้งหมด', val: '1,248 รายการ', fill: '#FFE500', x: 96 },
        { label: 'จำนวนแรงงานรวม', val: '3,620 คน', fill: '#6EE7B7', x: 468 },
        { label: 'ยอดเงินหลักประกันรวม', val: '3,620,000 บาท', fill: '#BFDBFE', x: 840 },
      ];
      kpis.forEach((k, i) => {
        const lift = easeInOutCubic((p - i * 0.08) / 0.25);
        drawNeoBox(ctx, k.x, 152 + (1 - lift) * 18, 344, 114, { fill: k.fill, radius: 14, shadow: 6 });
        ctx.fillStyle = '#000000';
        ctx.font = `800 16px ${FONT_TH}`;
        ctx.fillText(k.label, k.x + 22, 188 + (1 - lift) * 18);
        ctx.font = `900 30px ${FONT_TH}`;
        ctx.fillText(k.val, k.x + 22, 238 + (1 - lift) * 18);
      });

      // Summary bar chart card
      drawNeoBox(ctx, 96, 292, 1088, 290, { fill: '#FFFFFF', radius: 16, shadow: 6 });
      ctx.fillStyle = '#000000';
      ctx.font = `900 20px ${FONT_TH}`;
      ctx.fillText('สรุปยอดแยกตามสำนักงานจัดหางาน (ซิงค์ประหยัดโควตาอัตโนมัติ)', 128, 334);
      drawButton(ctx, 920, 308, 236, 40, '⬇ ส่งออกไฟล์ CSV', '#6EE7B7');

      const bars = [
        { label: 'สจจ.ชลบุรี', pct: 0.88, val: '420 คน', color: '#60A5FA' },
        { label: 'สจจ.สมุทรปราการ', pct: 0.74, val: '355 คน', color: '#6EE7B7' },
        { label: 'สจจ.ปทุมธานี', pct: 0.62, val: '298 คน', color: '#FFE500' },
        { label: 'สจก.พื้นที่ 1', pct: 0.5, val: '240 คน', color: '#E9D5FF' },
      ];
      const grow = easeInOutCubic((p - 0.15) / 0.55);
      bars.forEach((b, idx) => {
        const by = 372 + idx * 48;
        ctx.fillStyle = '#111827';
        ctx.font = `800 16px ${FONT_TH}`;
        ctx.fillText(b.label, 128, by + 24);

        const maxW = 720;
        const bw = Math.max(24, maxW * b.pct * grow);
        drawNeoBox(ctx, 310, by, bw, 32, { fill: b.color, radius: 6, borderWidth: 2.5, shadow: 2 });
        ctx.fillStyle = '#000000';
        ctx.font = `900 15px ${FONT_TH}`;
        ctx.fillText(b.val, 310 + bw + 14, by + 22);
      });
      break;
    }

    case 'corr_open_robot': {
      // Background dimmed main page hint
      drawNeoBox(ctx, 120, 152, 1040, 360, { fill: '#FFFFFF', radius: 16, shadow: 5 });
      ctx.fillStyle = '#64748B';
      ctx.font = `800 20px ${FONT_TH}`;
      ctx.fillText('หน้าจอการทำงานหลักของเจ้าหน้าที่...', 160, 210);
      ctx.font = `700 17px ${FONT_TH}`;
      ctx.fillText('พบว่าบันทึกเลขที่คำขอ / เลข 13 หลัก / ชื่อแรงงานผิดพลาด -> กดปุ่มหุ่นยนต์ด้านล่างขวาได้เลย', 160, 250);

      // Floating JEABNAKUB button highlighted
      const rx = 910;
      const ry = 468;
      // Red alert badge
      drawNeoBox(ctx, rx - 16, ry - 22, 148, 28, { fill: '#FF6B6B', radius: 6, borderWidth: 2, shadow: 2 });
      ctx.fillStyle = '#000000';
      ctx.font = `900 13px ${FONT_TH}`;
      ctx.fillText('แจ้งแก้ไขข้อมูล', rx + 8, ry - 3);

      const pressed = p > 0.62 && p < 0.74;
      drawNeoBox(ctx, rx + (pressed ? 3 : 0), ry + (pressed ? 3 : 0), 270, 82, {
        fill: p > 0.55 ? '#FFE500' : '#60A5FA',
        radius: 18,
        borderWidth: 3.5,
        shadow: pressed ? 1 : 6,
      });
      drawNeoBox(ctx, rx + 14 + (pressed ? 3 : 0), ry + 13 + (pressed ? 3 : 0), 56, 56, {
        fill: '#FFFFFF',
        radius: 12,
        borderWidth: 2.5,
        shadow: 2,
      });
      drawRobotIcon(ctx, rx + 16 + (pressed ? 3 : 0), ry + 15 + (pressed ? 3 : 0), 52);

      ctx.fillStyle = '#000000';
      ctx.font = `900 19px ${FONT_TH}`;
      ctx.fillText('JEABNAKUB', rx + 84, ry + 38);
      ctx.font = `700 14px ${FONT_TH}`;
      ctx.fillText('แจ้งข้อมูลที่บันทึกผิด', rx + 84, ry + 62);

      drawCallout(ctx, 510, 488, 'คลิกที่นี่เพื่อเปิดฟอร์มแจ้งแก้ไข (ลากย้ายซ้าย-ขวาได้)  ➜', '#FFE500');

      const cx = lerp(640, rx + 140, easeInOutCubic((p - 0.15) / 0.45));
      const cy = lerp(320, ry + 42, easeInOutCubic((p - 0.15) / 0.45));
      drawCursor(ctx, cx, cy, p > 0.64 && p < 0.76 ? (p - 0.64) / 0.12 : 0);
      break;
    }

    case 'corr_office_workerid': {
      drawNeoBox(ctx, 210, 138, 860, 456, { fill: '#FFFFFF', radius: 18, shadow: 8 });
      // Modal Yellow Header
      drawNeoBox(ctx, 210, 138, 860, 56, { fill: '#FFE500', radius: 16, borderWidth: 3, shadow: 0 });
      ctx.fillStyle = '#000000';
      ctx.font = `900 20px ${FONT_TH}`;
      ctx.fillText('แจ้งข้อมูลที่บันทึกผิด & ติดตามสถานะ (JEABNAKUB)', 242, 174);

      // Tabs
      drawButton(ctx, 242, 208, 390, 38, 'ส่งเรื่องแจ้งแก้ไข', '#FFE500');
      drawButton(ctx, 648, 208, 390, 38, 'ติดตามสถานะ (1)', '#FFFFFF');

      // Office selector + region chips
      drawField(
        ctx,
        242,
        286,
        796,
        48,
        'สำนักงานจัดหางาน (ทั้งหมด 86 แห่ง) *',
        p > 0.42 ? 'สำนักงานจัดหางานจังหวัดปทุมธานี' : 'ค้นหาสำนักงาน...',
        { focused: p < 0.48, badge: 'ภาคกลาง' }
      );

      // Region filter tags
      const regions = ['ทุกภูมิภาค', 'กรุงเทพมหานคร', 'ภาคกลาง', 'ภาคเหนือ', 'ภาคอีสาน', 'ภาคใต้'];
      let rx = 242;
      regions.forEach((rg, idx) => {
        ctx.font = `800 13px ${FONT_TH}`;
        const w = ctx.measureText(rg).width + 20;
        drawNeoBox(ctx, rx, 348, w, 28, {
          fill: idx === 2 && p > 0.25 ? '#FFE500' : '#F1F5F9',
          radius: 6,
          borderWidth: 2,
          shadow: 0,
        });
        ctx.fillStyle = '#000000';
        ctx.fillText(rg, rx + 10, 367);
        rx += w + 8;
      });

      // 13-digit Worker ID input
      const workerId = typedText('1-1002-00456-78-9', p, 0.48, 0.9);
      const digitCount = workerId.replace(/\D/g, '').length;
      drawField(ctx, 242, 434, 796, 52, 'เลขประจำตัวแรงงาน (บังคับกรอก 13 หลัก) *', workerId, {
        focused: p >= 0.48,
        mono: true,
        badge: digitCount === 13 ? '13/13 หลัก ✓ ครบแล้ว' : `${digitCount}/13 หลัก`,
      });

      if (digitCount === 13) {
        drawCallout(ctx, 242, 506, '✓ ตรวจสอบครบ 13 หลักอัตโนมัติ ป้องกันเลขผิดพลาด', '#6EE7B7');
      }

      const cx = lerp(450, 420, easeInOutCubic((p - 0.2) / 0.4));
      const cy = lerp(362, 460, easeInOutCubic((p - 0.2) / 0.4));
      drawCursor(ctx, cx, cy, p > 0.28 && p < 0.36 ? (p - 0.28) / 0.08 : 0);
      break;
    }

    case 'corr_details_contact': {
      drawNeoBox(ctx, 210, 138, 860, 456, { fill: '#FFFFFF', radius: 18, shadow: 8 });
      drawNeoBox(ctx, 210, 138, 860, 56, { fill: '#FFE500', radius: 16, borderWidth: 3, shadow: 0 });
      ctx.fillStyle = '#000000';
      ctx.font = `900 20px ${FONT_TH}`;
      ctx.fillText('กรอกรายละเอียดที่ต้องการแก้ไข & ข้อมูลผู้แจ้ง', 242, 174);

      const det = typedText(
        'บันทึกเลขที่ใบเสร็จผิดจาก 00891 ขอแก้ไขเป็น 00892 ครับ',
        p,
        0.06,
        0.44
      );
      drawField(ctx, 242, 238, 796, 86, 'รายละเอียดข้อมูลที่ต้องการแก้ไข *', det, {
        focused: p < 0.45,
      });

      const nameVal = typedText('นายสมชาย ใจดี', p, 0.46, 0.66);
      const phoneVal = typedText('081-234-5678', p, 0.66, 0.82);

      drawField(ctx, 242, 376, 386, 50, 'ชื่อ-นามสกุลผู้แจ้ง *', nameVal, {
        focused: p >= 0.46 && p < 0.66,
      });
      drawField(ctx, 652, 376, 386, 50, 'เบอร์โทรศัพท์ *', phoneVal, {
        focused: p >= 0.66 && p < 0.84,
        mono: true,
      });

      drawCallout(
        ctx,
        242,
        444,
        '🔒 ชื่อและเบอร์โทรจะบันทึกลง Google Sheet และแอดมินเท่านั้น (ไม่แสดงหน้าสาธารณะ)',
        '#FEF3C7'
      );

      drawButton(
        ctx,
        748,
        516,
        290,
        52,
        '📨 ส่งเรื่องแจ้งแก้ไขข้อมูล',
        '#6EE7B7',
        p > 0.86 && p < 0.96
      );

      const cx = lerp(520, 890, easeInOutCubic((p - 0.72) / 0.16));
      const cy = lerp(402, 540, easeInOutCubic((p - 0.72) / 0.16));
      drawCursor(ctx, cx, cy, p > 0.88 && p < 0.96 ? (p - 0.88) / 0.08 : 0);
      break;
    }

    case 'corr_submitted_clear': {
      drawNeoBox(ctx, 220, 148, 840, 434, { fill: '#FFFFFF', radius: 18, shadow: 8 });
      drawNeoBox(ctx, 220, 148, 840, 56, { fill: '#FFE500', radius: 16, borderWidth: 3, shadow: 0 });
      ctx.fillStyle = '#000000';
      ctx.font = `900 20px ${FONT_TH}`;
      ctx.fillText('แจ้งข้อมูลที่บันทึกผิด & ติดตามสถานะ', 252, 184);

      // Green clean success box
      drawNeoBox(ctx, 256, 230, 768, 152, { fill: '#D1FAE5', radius: 14, shadow: 4 });
      ctx.fillStyle = '#065F46';
      ctx.font = `900 24px ${FONT_TH}`;
      ctx.fillText('✓ ส่งเรื่องแจ้งแก้ไขข้อมูลสำเร็จแล้ว', 284, 274);
      ctx.fillStyle = '#000000';
      ctx.font = `800 18px ${FONT_MONO}`;
      ctx.fillText('รหัสอ้างอิง: corr_m8x9k2_a7f31b', 284, 308);
      drawButton(ctx, 830, 254, 170, 40, '📋 คัดลอกรหัส', '#FFFFFF', p > 0.35 && p < 0.45);
      ctx.fillStyle = '#064E3B';
      ctx.font = `700 16px ${FONT_TH}`;
      ctx.fillText('เมื่อแอดมินดำเนินการแก้ไขเสร็จ หุ่นยนต์ JEABNAKUB จะแจ้งเตือนให้ทราบทันทีครับ', 284, 356);

      // Prominent action buttons
      drawButton(ctx, 256, 412, 330, 52, 'แจ้งปัญหาใหม่ / แจ้งเรื่องเพิ่มเติม', '#FFE500');
      drawButton(ctx, 606, 412, 210, 52, 'ดูติดตามสถานะ', '#6EE7B7');
      drawButton(ctx, 836, 412, 188, 52, 'ปิด', '#FFFFFF');

      drawCallout(
        ctx,
        256,
        492,
        '✓ ฟอร์มและประวัติการพิมพ์ถูกล้างอัตโนมัติ ปลอดภัยบนเครื่องที่ใช้ร่วมกัน',
        '#E0E7FF'
      );

      drawCursor(ctx, 914, 274, p > 0.36 && p < 0.46 ? (p - 0.36) / 0.1 : 0);
      break;
    }

    case 'corr_track_realtime': {
      // Left: Robot badge popping up!
      drawNeoBox(ctx, 66, 200, 310, 290, { fill: '#FFFFFF', radius: 16, shadow: 6 });
      ctx.fillStyle = '#000000';
      ctx.font = `900 18px ${FONT_TH}`;
      ctx.fillText('แจ้งเตือนอัตโนมัติบนหน้าจอ', 92, 238);

      const pulse = p > 0.32 ? 1 : 0;
      drawNeoBox(ctx, 96, 278, 200, 30, { fill: '#FFE500', radius: 6, borderWidth: 2, shadow: 2 });
      ctx.fillStyle = '#000000';
      ctx.font = `900 13px ${FONT_TH}`;
      ctx.fillText('🔔 แอดมินตอบกลับ 1 เรื่อง!', 110, 298);

      drawNeoBox(ctx, 92, 316, 256, 80, {
        fill: pulse ? '#6EE7B7' : '#60A5FA',
        radius: 16,
        borderWidth: 3,
        shadow: 5,
      });
      drawNeoBox(ctx, 106, 330, 52, 52, { fill: '#FFFFFF', radius: 10, borderWidth: 2, shadow: 2 });
      drawRobotIcon(ctx, 108, 332, 48);
      ctx.fillStyle = '#000000';
      ctx.font = `900 17px ${FONT_TH}`;
      ctx.fillText('JEABNAKUB', 170, 354);
      ctx.font = `700 13px ${FONT_TH}`;
      ctx.fillText('คลิกดูข้อความ/ผลการแก้ไข', 170, 376);

      // Right: Status Tracking Tab view
      drawNeoBox(ctx, 412, 144, 804, 444, { fill: '#FFFFFF', radius: 16, shadow: 7 });
      drawNeoBox(ctx, 412, 144, 804, 52, { fill: '#6EE7B7', radius: 14, borderWidth: 3, shadow: 0 });
      ctx.fillStyle = '#000000';
      ctx.font = `900 19px ${FONT_TH}`;
      ctx.fillText('แท็บติดตามสถานะ (ค้นหาด้วยรหัสเรื่อง / กรองสถานะได้)', 440, 177);

      // Ticket card transitioning from Pending (Admin note) -> Resolved
      const isResolved = p > 0.55;
      drawNeoBox(ctx, 442, 220, 744, 336, {
        fill: isResolved ? '#F0FDF4' : '#FFFDF7',
        radius: 14,
        shadow: 4,
      });
      ctx.fillStyle = '#000000';
      ctx.font = `900 17px ${FONT_MONO}`;
      ctx.fillText('corr_m8x9k2_a7f31b', 468, 256);
      ctx.fillStyle = '#475569';
      ctx.font = `700 14px ${FONT_TH}`;
      ctx.fillText('สำนักงานจัดหางานจังหวัดปทุมธานี · เลข 13 หลัก: 1-1002-00456-78-9', 468, 282);

      // Status Pill
      drawNeoBox(ctx, 1020, 236, 140, 34, {
        fill: isResolved ? '#6EE7B7' : '#FDE68A',
        radius: 8,
        borderWidth: 2,
        shadow: 0,
      });
      ctx.fillStyle = '#000000';
      ctx.font = `900 15px ${FONT_TH}`;
      ctx.fillText(isResolved ? '✓ แก้ไขแล้ว' : '⏱ รอดำเนินการ', 1038, 259);

      // Details box (NO reporter name or phone shown!)
      drawNeoBox(ctx, 468, 304, 692, 68, { fill: '#FFFFFF', radius: 8, borderWidth: 1.5, shadow: 0 });
      ctx.fillStyle = '#111827';
      ctx.font = `700 16px ${FONT_TH}`;
      ctx.fillText('บันทึกเลขที่ใบเสร็จผิดจาก 00891 ขอแก้ไขเป็น 00892 ครับ', 484, 344);

      // Admin reply box
      drawNeoBox(ctx, 468, 392, 692, 118, {
        fill: isResolved ? '#D1FAE5' : '#FEF3C7',
        radius: 10,
        borderWidth: 2.5,
        shadow: 2,
      });
      ctx.fillStyle = isResolved ? '#065F46' : '#92400E';
      ctx.font = `900 16px ${FONT_TH}`;
      ctx.fillText(
        isResolved ? '✓ ผลการดำเนินการจากแอดมิน' : '💬 ข้อความ / หมายเหตุจากแอดมิน',
        488,
        424
      );
      ctx.fillStyle = '#000000';
      ctx.font = `800 17px ${FONT_TH}`;
      ctx.fillText(
        isResolved
          ? 'ดำเนินการแก้ไขเลขที่ใบเสร็จในชีตแถวที่ 42 เป็น 00892 เรียบร้อยแล้วครับ'
          : 'กรุณายืนยันเล่มที่ใบเสร็จอีกครั้ง เพื่อความถูกต้องครับ',
        488,
        462
      );
      break;
    }

    case 'admin_open_inbox': {
      drawNeoBox(ctx, 120, 142, 1040, 448, { fill: '#EEF2FF', radius: 16, shadow: 7 });
      ctx.fillStyle = '#000000';
      ctx.font = `900 21px ${FONT_TH}`;
      ctx.fillText('📥 กล่องรายการแจ้งข้อมูลที่บันทึกผิด (JEABNAKUB Real-time)', 152, 184);

      // Filter chips
      drawButton(ctx, 152, 204, 175, 36, 'รอดำเนินการ (3)', '#FFE500');
      drawButton(ctx, 338, 204, 155, 36, 'แก้ไขแล้ว (12)', '#FFFFFF');
      drawButton(ctx, 504, 204, 130, 36, 'ทั้งหมด (15)', '#FFFFFF');

      // Sample ticket cards visible to Admin (includes contact info)
      const tickets = [
        {
          id: 'corr_m8x9k2_a7f31b',
          office: 'สำนักงานจัดหางานจังหวัดปทุมธานี',
          worker: '1-1002-00456-78-9',
          contact: 'นายสมชาย ใจดี · 081-234-5678',
          detail: 'บันทึกเลขที่ใบเสร็จผิดจาก 00891 ขอแก้ไขเป็น 00892 ครับ',
        },
        {
          id: 'corr_m8x7p1_b9c04d',
          office: 'สำนักงานจัดหางานจังหวัดชลบุรี',
          worker: '0-0112-89001-23-4',
          contact: 'นางสาววิไล สุขใจ · 089-555-1234',
          detail: 'สะกดชื่อแรงงานต่างด้าวผิด ขอแก้เป็น MR. KYAW MIN HTET',
        },
      ];
      tickets.forEach((tk, idx) => {
        const ty = 262 + idx * 152;
        drawNeoBox(ctx, 152, ty, 976, 136, { fill: '#FFFFFF', radius: 12, shadow: 4 });
        ctx.fillStyle = '#000000';
        ctx.font = `900 16px ${FONT_TH}`;
        ctx.fillText(`📍 ${tk.office}`, 174, ty + 30);
        ctx.fillStyle = '#475569';
        ctx.font = `700 14px ${FONT_MONO}`;
        ctx.fillText(`เลข 13 หลัก: ${tk.worker}   |   ผู้แจ้ง: ${tk.contact}`, 174, ty + 58);
        ctx.fillStyle = '#111827';
        ctx.font = `700 16px ${FONT_TH}`;
        ctx.fillText(tk.detail, 174, ty + 96);
        drawNeoBox(ctx, 974, ty + 18, 134, 30, { fill: '#FDE68A', radius: 6, borderWidth: 2, shadow: 0 });
        ctx.fillStyle = '#000000';
        ctx.font = `900 13px ${FONT_TH}`;
        ctx.fillText('⏱ รอดำเนินการ', 990, ty + 38);
      });

      const cx = lerp(1140, 420, easeInOutCubic((p - 0.1) / 0.5));
      const cy = lerp(40, 320, easeInOutCubic((p - 0.1) / 0.5));
      drawCursor(ctx, cx, cy);
      break;
    }

    case 'admin_send_note': {
      drawNeoBox(ctx, 120, 146, 1040, 440, { fill: '#EEF2FF', radius: 16, shadow: 7 });
      ctx.fillStyle = '#000000';
      ctx.font = `900 21px ${FONT_TH}`;
      ctx.fillText('กรณีแอดมินไม่เข้าใจรายละเอียด -> ส่งหมายเหตุสอบถามกลับได้ทันที', 152, 188);

      drawNeoBox(ctx, 152, 214, 976, 260, { fill: '#FFFFFF', radius: 14, shadow: 4 });
      ctx.fillStyle = '#000000';
      ctx.font = `900 17px ${FONT_TH}`;
      ctx.fillText('📍 สำนักงานจัดหางานจังหวัดปทุมธานี  (corr_m8x9k2_a7f31b)', 176, 248);
      ctx.fillStyle = '#475569';
      ctx.font = `700 15px ${FONT_TH}`;
      ctx.fillText('รายละเอียดผู้แจ้ง: ขอแก้ไขเลขใบเสร็จเป็น 00892 (ไม่ได้ระบุเล่มที่)', 176, 282);

      const adminMsg = typedText('กรุณาระบุเล่มที่ใบเสร็จเพิ่มเติมด้วยครับ', p, 0.08, 0.55);
      drawField(ctx, 176, 338, 530, 50, 'พิมพ์ข้อความ/หมายเหตุถึงผู้แจ้ง', adminMsg, {
        focused: p < 0.65,
      });

      drawButton(
        ctx,
        722,
        338,
        244,
        50,
        'ส่งหมายเหตุ (รอดำเนินการ)',
        '#FDE68A',
        p > 0.68 && p < 0.78
      );
      drawButton(ctx, 980, 338, 124, 50, '✓ แก้ไขแล้ว', '#FFFFFF');

      if (p > 0.78) {
        drawCallout(
          ctx,
          176,
          412,
          '✓ ส่งข้อความถึงหุ่นยนต์ JEABNAKUB ของผู้แจ้งแบบ Real-time แล้ว (คงสถานะรอดำเนินการ)',
          '#FFE500'
        );
      }

      const cx = lerp(420, 844, easeInOutCubic((p - 0.5) / 0.2));
      const cy = 364;
      drawCursor(ctx, cx, cy, p > 0.7 && p < 0.79 ? (p - 0.7) / 0.09 : 0);
      break;
    }

    case 'admin_mark_resolved': {
      drawNeoBox(ctx, 100, 146, 1080, 440, { fill: '#EEF2FF', radius: 16, shadow: 7 });
      ctx.fillStyle = '#000000';
      ctx.font = `900 21px ${FONT_TH}`;
      ctx.fillText('ปิดงาน "แก้ไขแล้ว" -> แจ้งเตือนผู้แจ้ง + ซิงค์ Google Sheet อัตโนมัติ', 132, 188);

      // Admin card
      drawNeoBox(ctx, 132, 214, 1016, 172, {
        fill: p > 0.58 ? '#F0FDF4' : '#FFFFFF',
        radius: 14,
        shadow: 4,
      });
      ctx.fillStyle = '#000000';
      ctx.font = `900 17px ${FONT_TH}`;
      ctx.fillText('📍 สำนักงานจัดหางานจังหวัดปทุมธานี  (corr_m8x9k2_a7f31b)', 156, 248);

      const resolvedNote = typedText('แก้ไขเลขที่ใบเสร็จแถวที่ 42 เรียบร้อยแล้วครับ', p, 0.06, 0.42);
      drawField(ctx, 156, 296, 610, 50, 'หมายเหตุแอดมิน', resolvedNote, { focused: p < 0.45 });
      drawButton(ctx, 782, 296, 160, 50, 'รอดำเนินการ', '#FFFFFF');
      drawButton(
        ctx,
        956,
        296,
        166,
        50,
        '✓ แก้ไขแล้ว',
        '#6EE7B7',
        p > 0.5 && p < 0.62
      );

      // Dual real-time sync confirmation cards
      if (p > 0.6) {
        const pop = easeInOutCubic((p - 0.6) / 0.2);
        ctx.save();
        ctx.globalAlpha = pop;
        drawNeoBox(ctx, 132, 412, 492, 144, { fill: '#D1FAE5', radius: 14, shadow: 4 });
        ctx.fillStyle = '#065F46';
        ctx.font = `900 18px ${FONT_TH}`;
        ctx.fillText('1. แจ้งเตือนผู้แจ้ง (Real-time)', 158, 448);
        ctx.fillStyle = '#000000';
        ctx.font = `700 15px ${FONT_TH}`;
        ctx.fillText('• หุ่นยนต์ JEABNAKUB ขึ้นป้ายสีเขียวแจ้งเตือนทันที', 158, 482);
        ctx.fillText('• แสดงหมายเหตุและเวลาอัปเดตในแท็บติดตามสถานะ', 158, 512);

        drawNeoBox(ctx, 656, 412, 492, 144, { fill: '#FEF3C7', radius: 14, shadow: 4 });
        ctx.fillStyle = '#92400E';
        ctx.font = `900 18px ${FONT_TH}`;
        ctx.fillText('2. ซิงค์แท็บ "แจ้งแก้ไขข้อมูล" (Google Sheet)', 682, 448);
        ctx.fillStyle = '#000000';
        ctx.font = `700 15px ${FONT_TH}`;
        ctx.fillText('• คอลัมน์ J สถานะ -> เปลี่ยนเป็น "แก้ไขแล้ว"', 682, 482);
        ctx.fillText('• คอลัมน์ K–L -> บันทึกหมายเหตุ & เวลาอัปเดต', 682, 512);
        ctx.restore();
      }

      const cx = lerp(520, 1038, easeInOutCubic((p - 0.36) / 0.16));
      const cy = 322;
      drawCursor(ctx, cx, cy, p > 0.52 && p < 0.62 ? (p - 0.52) / 0.1 : 0);
      break;
    }
  }

  // Overlay chapter badge + cinema subtitle bar
  drawChapterBadgeAndSubtitle(ctx, scene, sceneIndex, totalScenes, p);
}
