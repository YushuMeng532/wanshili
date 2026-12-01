(() => {
  'use strict';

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
    const sw = media.videoWidth || media.naturalWidth || media.width;
    const sh = media.videoHeight || media.naturalHeight || media.height;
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

  function font(ctx, state, size, role) {
    const key = state.calendarFonts?.[role] || state.font;
    ctx.font = size + 'px "Share-' + key + '",' + fallback;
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

  function outputSize(state, maxEdge = 1440) {
    const options = { portrait:[3,4], landscape:[4,3], square:[1,1] };
    const [w,h] = options[state.ratio] || state.freeSize || options.portrait;
    const scale = maxEdge / Math.max(w,h);
    const even = value => Math.max(2, Math.round(value / 2) * 2);
    return { width:even(w * scale), height:even(h * scale) };
  }

  function fitPanel(rect, kind, position) {
    const base = { w:950, h:kind === 'month' ? 635 : 664 };
    const scale = Math.min(rect.w / base.w, rect.h / base.h);
    const w = base.w * scale;
    const h = base.h * scale;
    return { x:rect.x + (rect.w-w)*position.x, y:rect.y + (rect.h-h)*position.y,
      w,h,scale, base, travelX:rect.w-w, travelY:rect.h-h };
  }

  function calendarTiles(state,width,height) {
    const year = state.calendarView === 'year';
    const style = state.calendarStyles[state.calendarView];
    const verticalWeekdays = !year && style === 'grid';
    const sundayFirst = !year && style !== 'boundary';
    const {year:activeYear,month,cells} = state.month;
    let days = cells;
    if (year) days = Array.from({length:12},(_,i)=>({day:i+1}));
    else if (sundayFirst) {
      days = Array(new Date(activeYear,month-1,1,12).getDay()).fill(null).concat(cells.filter(Boolean));
      while (days.length%7) days.push(null);
    }
    const columns = year ? (width/height > 1.05 ? 4 : 3) : verticalWeekdays ? days.length/7 : 7;
    const rows = days.length/columns;
    const framed = style === 'frame', connected = style === 'paper' || style === 'grid';
    const gap = connected ? 0 : year ? 23 : framed ? 8 : 13;
    const availableH = height*(style === 'frame' && !year ? .58 : .69);
    const gridWidth = width*(style === 'frame' ? .76 : verticalWeekdays ? .80 : .86);
    const aspect = year || framed || verticalWeekdays ? 1 : style === 'paper' ? 1.22 : .76;
    const stepW = Math.min(gridWidth/columns,availableH/rows/aspect);
    const stepH = stepW*aspect;
    const x = (width-stepW*columns+gap)/2+(verticalWeekdays ? width*.022 : 0);
    const y = height*.23+(availableH-stepH*rows)/2;
    const tiles = days.map((day,index)=>{
      const column = verticalWeekdays ? Math.floor(index/7) : index%columns;
      const row = verticalWeekdays ? 6-index%7 : Math.floor(index/columns);
      return {day,x:x+column*stepW,y:y+row*stepH,w:stepW-gap,h:stepH-gap};
    });
    return {tiles,year,style,verticalWeekdays,sundayFirst,x,y,stepW,stepH,gap,columns,rows};
  }

  function paintTiles(ctx,state,layout,width,height,media) {
    const {tiles,year,style,verticalWeekdays,sundayFirst,x,y,stepW,stepH,gap,columns,rows} = layout;
    const paper = style === 'paper';
    const shade = paper ? state.panel : state.calendarBackdrop;
    const rgb = [1,3,5].map(start=>parseInt(shade.slice(start,start+2),16));
    const pale = !paper && (media || rgb[0]*.299+rgb[1]*.587+rgb[2]*.114 < 142);
    const color = state.calendarInk || (pale ? '#fffaf4' : '#27343e');
    const edge = paper ? '#ba8881' : pale ? '#f6f1e5' : '#566b75';
    const english = state.language === 'en';

    ctx.fillStyle = shade;
    if (!media || paper) {
      ctx.globalAlpha = state.alpha;
      ctx.fillRect(0,0,width,height);
      ctx.globalAlpha = 1;
    } else {
      ctx.globalAlpha = state.calendarDim;
      ctx.fillRect(0,0,width,height);
      ctx.globalAlpha = 1;
    }
    if (paper) {
      ctx.fillStyle = 'rgba(129,103,85,.07)';
      for (let i=0;i<1900;i++) {
        ctx.fillRect(i*73.13%width,i*137.31%height,1+i%3,1);
      }
    }
    const title = year ? String(state.month.year) : english ? months[state.month.month-1]+' '+state.month.year :
      state.month.year+'年'+state.month.month+'月';
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(15,24,34,.65)';
    ctx.shadowBlur = pale ? 6 : 0;
    font(ctx,state,Math.min(style === 'boundary' ? 61 : 80,height*.09),'title');
    ctx.fillText(title,width/2,height*.13,width*.86);

    if (!year) {
      const names = english ? weekdays.slice() : Array.from('一二三四五六日');
      if (sundayFirst) names.unshift(names.pop());
      font(ctx,state,Math.min(29,stepW*.21),'weekday');
      for (let i=0;i<7;i++) {
        ctx.fillText(names[i],verticalWeekdays ? x-width*.037 : x+i*stepW+(stepW-gap)/2,
          verticalWeekdays ? y+(6-i+.5)*stepH : y-Math.min(33,stepH*.35));
      }
    }
    for (const tile of tiles) {
      const number = tile.day?.day;
      if (number) {
        const content = state.calendarEntries[(year ? 'y' : 'm')+number];
        const label = year ? (english ? months[number-1].slice(0,3).toUpperCase() : number+'月') : String(number);
        ctx.save();
        ctx.beginPath();
        ctx.rect(tile.x,tile.y,tile.w,tile.h);
        ctx.clip();
        ctx.shadowBlur = 0;
        if (content?.image) cover(ctx,content.image,{x:.5,y:.5,zoom:1},tile.x,tile.y,tile.w,tile.h);
        ctx.shadowBlur = pale || content?.image ? 7 : 0;
        ctx.fillStyle = content?.image ? '#fffaf4' : paper && !state.calendarInk ? '#865357' : color;
        const size = Math.min(30,tile.w*(year ? .17 : .23),tile.h*.23);
        const centered = year || style === 'grid' && !content;
        const labelY = style === 'grid' && !content ? tile.y+tile.h/2 : tile.y+size*.94;
        ctx.textAlign = centered ? 'center' : 'left';
        font(ctx,state,size,year ? 'month' : 'date');
        ctx.fillText(label,tile.x+(centered ? tile.w/2 : size*.42),labelY,tile.w-size*.84);
        if (!year && state.circles && tile.day.marked) {
          ctx.strokeStyle = pale ? '#f4c6a7' : '#a65f55';
          ctx.lineWidth = 2;
          ctx.beginPath();
          const numberX = centered ? tile.x+tile.w/2 : tile.x+size;
          ctx.ellipse(numberX,labelY,size*.78,size*.67,0,0,Math.PI*2);
          ctx.stroke();
        }
        if (!year && !content) {
          const detail = tile.day.labels?.find(item =>
            item.category === 'solar-term' ? state.terms : state.holidays);
          if (detail) {
            ctx.fillStyle = color;
            ctx.textAlign = 'center';
            font(ctx,state,Math.min(18,tile.w*.18),detail.category === 'solar-term' ? 'term' : 'holiday');
            ctx.fillText(detail.shortName,tile.x+tile.w/2,tile.y+tile.h*.79,tile.w*.86);
          }
        }
        if (content?.text) {
          ctx.fillStyle = color;
          const textSize = Math.min(24,tile.w*.23,tile.h*.21);
          const step = textSize*1.29;
          const top = tile.y+size*1.68;
          const limit = Math.max(1,Math.floor((tile.y+tile.h-top)/step));
          ctx.textAlign = 'center';
          if (content.font) font(ctx,{font:content.font},textSize);
          else font(ctx,state,textSize,'entry');
          const wrapped = lines(ctx,content.text,tile.w*.86,limit).rows;
          const center = top+(tile.y+tile.h-top-wrapped.length*step)/2;
          wrapped.forEach((line,index)=>ctx.fillText(line,tile.x+tile.w/2,center+(index+.5)*step,tile.w*.86));
        }
        ctx.restore();
      }
      if (style === 'frame') {
        ctx.shadowBlur = 0;
        ctx.strokeStyle = edge;
        ctx.lineWidth = 2.8;
        ctx.strokeRect(tile.x,tile.y,tile.w,tile.h);
      }
    }
    if (paper || style === 'grid') {
      ctx.shadowBlur = 0;
      ctx.strokeStyle = edge;
      ctx.lineWidth = paper ? 1.7 : 2.8;
      ctx.beginPath();
      for (let i=0;i<=columns;i++) {ctx.moveTo(x+i*stepW,y);ctx.lineTo(x+i*stepW,y+rows*stepH);}
      for (let i=0;i<=rows;i++) {ctx.moveTo(x,y+i*stepH);ctx.lineTo(x+columns*stepW,y+i*stepH);}
      ctx.stroke();
    }
  }

  function composition(state, raw) {
    const width = 1080;
    const output = outputSize(state);
    const height = width * output.height / output.width;
    const all = { x:0, y:0, w:width, h:height };
    if (raw) return { width,height,photo:all };
    const hasContent = state.kind !== 'image';
    if (state.style === 'background') {
      const gap = Math.min(62, height * .075);
      const panel = hasContent ? fitPanel({
        x:gap,y:gap,w:width-gap*2,h:height-gap*2
      },state.kind,state.panelPosition || {x:.5,y:1}) : null;
      if (panel) {
        const scale = Math.min(panel.scale, width * .82 / panel.base.w, height * .73 / panel.base.h);
        panel.w = panel.base.w * scale;
        panel.h = panel.base.h * scale;
        panel.scale = scale;
        panel.travelX = width-gap*2-panel.w;
        panel.travelY = height-gap*2-panel.h;
        const position=state.panelPosition || {x:.5,y:1};
        panel.x = gap + panel.travelX * position.x;
        panel.y = gap + panel.travelY * position.y;
      }
      return { width,height,photo:all,panel };
    }
    const beside = width > height * 1.06;
    if (state.style === 'postcard') {
      if (!hasContent) return {width,height,photo:all};
      const photo = beside ? {...all,w:width*.47} : {...all,h:height*.47};
      const tile = beside
        ? {x:photo.w,y:0,w:width-photo.w,h:height}
        : {x:0,y:photo.h,w:width,h:height-photo.h};
      const padding = Math.min(tile.w,tile.h)*.048;
      const panel = fitPanel({
        x:tile.x+padding,y:tile.y+padding,w:tile.w-padding*2,h:tile.h-padding*2
      },state.kind,{x:.5,y:.5});
      return {width,height,photo,panel,tile};
    }
    const margin = Math.min(74,height*.08);
    const frame = Math.min(31,height*.055);
    const paper = {x:margin,y:margin,w:width-margin*2,h:height-margin*2};
    const inset = {x:paper.x+frame,y:paper.y+frame,w:paper.w-frame*2,h:paper.h-frame*2};
    if (!hasContent) {
      return { width,height,paper,photo:{...inset,h:inset.h-Math.min(78,height*.1)} };
    }
    const gap = frame * .8;
    const photo = beside ? {...inset,w:inset.w*.43} : {...inset,h:inset.h*.48};
    const panelArea = beside
      ? {x:photo.x+photo.w+gap,y:inset.y,w:inset.w-photo.w-gap,h:inset.h}
      : {x:inset.x,y:photo.y+photo.h+gap,w:inset.w,h:inset.h-photo.h-gap};
    const panel = fitPanel(panelArea,state.kind,{x:.5,y:.5});
    return { width,height,paper,photo,panel,panelArea };
  }

  function geometry(state,raw = false) {
    const layout = composition(state,raw);
    if (raw || state.kind !== 'month') return layout;
    const calendarArea = layout.tile || layout.panelArea || {x:0,y:0,w:layout.width,h:layout.height};
    return {...layout,calendarArea,calendar:calendarTiles(state,calendarArea.w,calendarArea.h)};
  }

  function paint(canvas, state, media, raw = false) {
    const {width,height,paper,photo,panel,tile,calendar,calendarArea} = geometry(state,raw);
    const ctx = canvas.getContext('2d');
    ctx.save();
    ctx.scale(canvas.width / width, canvas.height / height);
    ctx.fillStyle = state.background;
    ctx.fillRect(0,0,width,height);
    if (paper) {
      ctx.fillStyle = '#fffaf1';
      rounded(ctx,paper.x,paper.y,paper.w,paper.h,8);
      ctx.fill();
      ctx.fillStyle = state.background;
      ctx.fillRect(photo.x,photo.y,photo.w,photo.h);
    }
    cover(ctx,media,state.crop,photo.x,photo.y,photo.w,photo.h);
    if (calendar) {
      ctx.translate(calendarArea.x,calendarArea.y);
      ctx.beginPath();
      ctx.rect(0,0,calendarArea.w,calendarArea.h);
      ctx.clip();
      paintTiles(ctx,state,calendar,calendarArea.w,calendarArea.h,state.style === 'background' ? media : null);
      ctx.restore();
      return false;
    }
    if (tile) {
      ctx.globalAlpha = state.alpha;
      ctx.fillStyle = state.panel;
      ctx.fillRect(tile.x,tile.y,tile.w,tile.h);
      ctx.globalAlpha = 1;
    }
    let shortened = false;
    if (panel) {
      ctx.translate(panel.x,panel.y);
      ctx.scale(panel.scale,panel.scale);
      const box = { x:0,y:0,w:panel.base.w,h:panel.base.h };
      if (!tile) {
        ctx.globalAlpha = state.alpha;
        ctx.fillStyle = state.panel;
        rounded(ctx,0,0,box.w,box.h,paper ? 13 : 40);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      if (state.kind === 'diary') shortened = diaryLayout(ctx,state,box);
      else monthLayout(ctx,state,box);
    }
    ctx.restore();
    return shortened;
  }

  window.WanshiliShareCanvas = { paint, geometry, outputSize };
})();
