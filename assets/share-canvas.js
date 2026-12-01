(() => {
  'use strict';

  const width = 1080;
  const height = 1350;
  const ink = '#263842';
  const dim = '#4b6069';
  const numbers = ['一','二','三','四','五','六','七','八','九','十','十一','十二'];
  const months = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  const weekdays = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
  const fallback = '"PingFang SC","Microsoft YaHei",sans-serif';

  function rounded(ctx, x, y, w, h, radius) {
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function cover(ctx, media, crop, x, y, w, h) {
    if (!media) return;
    const sw = media.videoWidth || media.naturalWidth;
    const sh = media.videoHeight || media.naturalHeight;
    if (!(sw && sh) || (media.videoWidth && media.readyState < 2)) return;
    const scale = Math.max(w / sw, h / sh) * crop.zoom;
    const dw = sw * scale;
    const dh = sh * scale;
    ctx.save();
    rounded(ctx, x, y, w, h, 0);
    ctx.clip();
    ctx.drawImage(media, x + (w - dw) * crop.x, y + (h - dh) * crop.y, dw, dh);
    ctx.restore();
  }

  function font(ctx, state, size) {
    ctx.font = size + 'px "Share-' + state.font + '",' + fallback;
  }

  function narrow(ctx, text, available) {
    if (ctx.measureText(text).width <= available) return text;
    const letters = Array.from(text);
    while (letters.length && ctx.measureText(letters.join('') + '…').width > available) letters.pop();
    return letters.join('') + '…';
  }

  function lines(ctx, text, available, limit) {
    const result = [];
    let current = '';
    for (const character of text) {
      if (character === '\n' || ctx.measureText(current + character).width > available) {
        if (result.length === limit - 1) {
          result.push(narrow(ctx, current + '…', available));
          return { rows: result, shortened: true };
        }
        result.push(current);
        current = character === '\n' ? '' : character;
      } else current += character;
    }
    if (current || !result.length) result.push(current);
    return { rows: result, shortened: false };
  }

  function monthLayout(ctx, state, box) {
    const { year, month, cells } = state.month;
    const { x, y, w, h } = box;
    const english = state.language === 'en';
    const padding = 43;
    const dayWidth = (w - 2 * padding) / 7;
    const caption = english ? months[month - 1] + ' ' + year : year + '年' + numbers[month - 1] + '月';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = ink;
    font(ctx, state, 56);
    ctx.fillText(caption, x + w / 2, y + 65, w - 2 * padding);
    const weekdaysY = y + 129;
    font(ctx, state, 26);
    ctx.fillStyle = dim;
    for (let i = 0; i < 7; i++) {
      ctx.fillText(english ? weekdays[i] : '一二三四五六日'[i], x + padding + (i + .5) * dayWidth, weekdaysY);
    }
    const gridTop = weekdaysY + 34;
    const rowHeight = (y + h - 28 - gridTop) / (cells.length / 7);
    for (const [index, cell] of cells.entries()) {
      if (!cell) continue;
      const cx = x + padding + (index % 7 + .5) * dayWidth;
      const cy = gridTop + (Math.floor(index / 7) + .39) * rowHeight;
      const label = cell.labels.find(item => state.holidays && item.category !== 'solar-term' || state.terms && item.category === 'solar-term');
      ctx.fillStyle = ink;
      font(ctx, state, 39);
      ctx.fillText(String(cell.day), cx, cy);
      if (state.circles && cell.marked) {
        ctx.beginPath();
        ctx.ellipse(cx, cy, 31, 29, -.18, 0, 2 * Math.PI);
        ctx.strokeStyle = '#875365';
        ctx.lineWidth = 3;
        ctx.stroke();
      }
      if (label) {
        ctx.fillStyle = label.category === 'solar-term' ? '#535d3d' : '#804a5b';
        font(ctx, state, 21);
        ctx.fillText(narrow(ctx, label.shortName, dayWidth - 7), cx, cy + Math.min(40, rowHeight * .45));
      }
    }
  }

  function diaryLayout(ctx, state, box) {
    const { diary } = state;
    const { x, y, w, h } = box;
    const left = x + 49;
    const maxWidth = w - 98;
    let top = y + 49;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    if (state.dateVisible) {
      ctx.fillStyle = ink;
      font(ctx, state, 51);
      const title = state.language === 'en' ? months[diary.month - 1] + ' ' + diary.day + ', ' + diary.year : diary.date;
      ctx.fillText(title, left, top, maxWidth);
      top += 69;
    }
    if (state.lunar && diary.lunar) {
      ctx.fillStyle = dim;
      font(ctx, state, 26);
      ctx.fillText(diary.lunar, left, top, maxWidth);
      top += 44;
    }
    const titles = diary.references.filter((_,index) => !state.hiddenReferences[index]).map(({ title }) => title).filter(Boolean);
    const referenceLimit = Math.max(0, Math.min(3, titles.length));
    const bodyRoom = y + h - 50 - top - (referenceLimit ? 70 + 31 * referenceLimit : 0);
    ctx.fillStyle = ink;
    font(ctx, state, state.style === 'background' ? 35 : 32);
    const lineHeight = 49;
    const result = lines(ctx, diary.text, maxWidth, Math.max(1, Math.floor(bodyRoom / lineHeight)));
    result.rows.forEach((row, index) => ctx.fillText(row, left, top + index * lineHeight));
    if (referenceLimit) {
      const base = y + h - 51 - 31 * referenceLimit;
      ctx.strokeStyle = '#8a9a9f';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(left, base - 19);
      ctx.lineTo(x + w - 49, base - 19);
      ctx.stroke();
      ctx.fillStyle = dim;
      font(ctx, state, 25);
      titles.slice(0, referenceLimit).forEach((title, index) => {
        const remaining = titles.length - referenceLimit;
        const tail = index === referenceLimit - 1 && remaining ? ' +' + remaining : '';
        ctx.fillText(narrow(ctx, '• ' + title + tail, maxWidth), left, base + index * 31);
      });
    }
    return result.shortened;
  }

  function paint(canvas, state, media, raw = false) {
    const ctx = canvas.getContext('2d');
    ctx.save();
    ctx.scale(canvas.width / width, canvas.height / height);
    ctx.fillStyle = state.background;
    ctx.fillRect(0, 0, width, height);
    if (raw || state.style === 'background') cover(ctx, media, state.crop, 0, 0, width, height);
    if (raw) {
      ctx.restore();
      return false;
    }
    const hasContent = state.kind !== 'image';
    if (state.style !== 'background') {
      const polaroid = state.style === 'polaroid';
      const margin = polaroid ? 74 : 52;
      const w = width - 2 * margin;
      const photoHeight = hasContent ? (polaroid ? 590 : 515) : (polaroid ? 1090 : 1165);
      const paperTop = polaroid ? 77 : 55;
      ctx.fillStyle = polaroid ? '#fffaf1' : '#f7efe1';
      rounded(ctx, margin, paperTop, w, height - 2 * paperTop, polaroid ? 8 : 23);
      ctx.fill();
      const frame = polaroid ? 32 : 22;
      ctx.fillStyle = state.background;
      ctx.fillRect(margin + frame, paperTop + frame, w - 2 * frame, photoHeight);
      cover(ctx, media, state.crop, margin + frame, paperTop + frame, w - 2 * frame, photoHeight);
    }
    if (!hasContent) {
      ctx.restore();
      return false;
    }
    const framed = state.style !== 'background';
    const x = framed ? 112 : 65;
    const w = width - 2 * x;
    const h = state.kind === 'month' ? (framed ? 543 : 635) : (framed ? 534 : 664);
    const y = framed ? (state.style === 'polaroid' ? 694 : 661) : { top: 95, center: (height - h) / 2, bottom: height - h - 95 }[state.position];
    ctx.globalAlpha = state.alpha;
    ctx.fillStyle = state.panel;
    rounded(ctx, x, y, w, h, framed ? 13 : 40);
    ctx.fill();
    ctx.globalAlpha = 1;
    const box = { x, y, w, h };
    const shortened = state.kind === 'diary' ? diaryLayout(ctx, state, box) : (monthLayout(ctx, state, box), false);
    ctx.restore();
    return shortened;
  }

  window.WanshiliShareCanvas = { paint, width, height };
})();
