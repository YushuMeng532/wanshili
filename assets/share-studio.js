(() => {
  'use strict';

  const fonts = {
    zh: [
      ['noto-sans-sc','Noto Sans SC','清晰黑体'],
      ['noto-serif-sc','Noto Serif SC','书页宋体'],
      ['zcool-xiaowei','站酷小薇体','复古印刷'],
      ['long-cang','龙藏体','随笔手写'],
      ['ma-shan-zheng','马善政楷体','毛笔楷书']
    ],
    en: [
      ['inter','Inter','清晰无衬线'],
      ['playfair-display','Playfair Display','杂志衬线'],
      ['libre-baskerville','Libre Baskerville','书页印刷'],
      ['caveat','Caveat','随笔手写'],
      ['dancing-script','Dancing Script','连笔手写']
    ]
  };
  const localStyles = new Map();
  const maxClip = 12;
  const pickColors = ['#f1e6d6','#f7f5ee','#e2edf2','#e6e9d5','#f3dce3','#f5e7ac'];
  const canvas = () => document.createElement('canvas');
  const clamp = (x, min, max) => Math.min(max, Math.max(min, x));
  const button = (label, action, extra = '') =>
    '<button type="button" data-share-action="' + action + '" ' + extra + '>' + label + '</button>';
  const choice = (label, action, value, selected, disabled = false) =>
    button(label, action, 'data-value="' + value + '" aria-pressed="' + selected + '"' + (disabled ? ' disabled' : ''));
  const escapeText = value => String(value).replace(/[&<>]/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[character]));
  const time = seconds => Number(seconds).toFixed(1) + ' 秒';
  const mediaBridge = () => window.xhs && window.xhs.miniTool;
  const isMiniTool = () => Boolean(window.WanshiliMiniToolEdition || mediaBridge());

  function fontStyles(key) {
    if (!localStyles.has(key)) {
      const promise = new Promise((resolve, reject) => {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = 'assets/share-fonts/' + key + '.css';
        link.onload = resolve;
        link.onerror = () => { link.remove(); reject(Error('字体加载失败，请重试。')); };
        document.head.append(link);
      });
      localStyles.set(key, promise);
      promise.catch(() => localStyles.delete(key));
    }
    return localStyles.get(key);
  }

  function hex(h, s, v) {
    const high = v * 255;
    const low = high * (1 - s);
    const middle = (h / 60) % 2;
    const x = high - (high - low) * Math.abs(middle - 1);
    const parts = [[high,x,low],[x,high,low],[low,high,x],[low,x,high],[x,low,high],[high,low,x]];
    return '#' + parts[Math.floor(h / 60) % 6].map(c => Math.round(c).toString(16).padStart(2, '0')).join('');
  }

  function hsv(color) {
    const [r,g,b] = color.slice(1).match(/../g).map(channel => parseInt(channel,16) / 255);
    const max = Math.max(r,g,b);
    const difference = max - Math.min(r,g,b);
    let hue = 0;
    if (difference) {
      if (max === r) hue = (g - b) / difference;
      else if (max === g) hue = 2 + (b - r) / difference;
      else hue = 4 + (r - g) / difference;
    }
    return { h: (hue * 60 + 360) % 360, s: max ? difference / max : 0, v: max };
  }

  function mediaReady(el, eventName, initialize) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(false), 12000);
      function finish(ok) {
        clearTimeout(timer);
        el.removeEventListener(eventName, success);
        el.removeEventListener('error', failed);
        if (ok) resolve();
        else reject(Error('无法读取这种素材，请换一张图片或使用 MP4 视频。'));
      }
      const success = () => finish(true);
      const failed = () => finish(false);
      el.addEventListener(eventName, success);
      el.addEventListener('error', failed);
      initialize();
    });
  }

  function videoMime() {
    if (typeof MediaRecorder !== 'function' || !HTMLCanvasElement.prototype.captureStream) return '';
    return ['video/mp4;codecs=avc1.42001E','video/mp4','video/webm;codecs=vp8','video/webm']
      .find(type => MediaRecorder.isTypeSupported(type)) || '';
  }

  window.WanshiliShare = function ({ dialog, getData }) {
    const painter = window.WanshiliShareCanvas;
    let state, preview, color, frame = 0, busy = false, request = 0;
    let coverRequest = 0, playback = false, outputUrl;
    const small = canvas();
    small.width = 360;
    small.height = 450;

    const mediaEl = () => {
      const media = state && state.media;
      return media && (media.video && (playback || busy || !media.cover) ? media.video : media.cover || media.image);
    };

    function draw() {
      if (!state || !preview) return;
      const shortened = painter.paint(preview, state, mediaEl(), state.step === 1 || Boolean(color?.picking));
      const warning = dialog.querySelector('[data-share-crop-warning]');
      if (warning) warning.hidden = !shortened;
    }

    function message(text, isError = false) {
      const status = dialog.querySelector('[data-share-status]');
      if (!status) return;
      status.textContent = text;
      status.classList.toggle('share-error', isError);
    }

    function release(media) {
      if (!media) return;
      if (media.video) {
        media.video.pause();
        media.video.removeAttribute('src');
        media.video.load();
      }
      media.urls.forEach(url => URL.revokeObjectURL(url));
    }

    function clearOutput() {
      if (outputUrl) URL.revokeObjectURL(outputUrl);
      outputUrl = null;
      const button = dialog.querySelector('[data-share-result]');
      if (button) button.remove();
    }

    function stopPlayback() {
      playback = false;
      cancelAnimationFrame(frame);
      if (state?.media?.video) state.media.video.pause();
    }

    function resetMedia(type) {
      ++request;
      stopPlayback();
      clearOutput();
      release(state.media);
      state.media = null;
      state.type = type;
      state.crop = { zoom: 1, x: .5, y: .5 };
    }

    function seek(video, seconds) {
      if (Math.abs(video.currentTime - seconds) < .03 && video.readyState >= 2) return Promise.resolve();
      return mediaReady(video, 'seeked', () => { video.currentTime = seconds; });
    }

    function selectType(type) {
      state.type = type;
      render();
      if (type !== 'solid') dialog.querySelector('[data-share-file]').click();
    }

    async function readFiles(files) {
      if (!files.length) return;
      const session = state;
      const token = ++request;
      const media = { urls: [] };
      const url = file => {
        const objectURL = URL.createObjectURL(file);
        media.urls.push(objectURL);
        return objectURL;
      };
      const chosen = Array.from(files);
      const videoFile = chosen.find(file => file.type.startsWith('video/') || /\.(mp4|mov|webm|m4v)$/i.test(file.name));
      const imageFile = chosen.find(file => file !== videoFile);
      message('正在载入素材…');
      try {
        if (state.type === 'image' && !imageFile) throw Error('请选择一张图片。');
        if (state.type !== 'image' && !videoFile) {
          throw Error('请选择视频。实况照片可从相册先导出视频，再和封面照片一同选入。');
        }
        if (videoFile) {
          if (isMiniTool()) throw Error('请在网页版编辑视频素材。');
          if (videoFile.size > 150 * 1024 * 1024) throw Error('请选择小于 150 MB 的视频。');
          const video = document.createElement('video');
          video.muted = true;
          video.playsInline = true;
          video.preload = 'auto';
          media.video = video;
          await mediaReady(video, 'loadeddata', () => { video.src = url(videoFile); });
          if (!Number.isFinite(video.duration) || video.duration < .35) throw Error('请选择至少 0.35 秒的视频。');
          media.from = 0;
          media.to = Math.min(video.duration, maxClip);
          media.coverTime = 0;
        }
        if (imageFile) {
          if (imageFile.size > 45 * 1024 * 1024) throw Error('请选择小于 45 MB 的图片。');
          const image = new Image();
          await mediaReady(image, 'load', () => { image.src = url(imageFile); });
          if (videoFile) media.cover = image;
          else media.image = image;
        }
        if (state !== session || request !== token) { release(media); return; }
        stopPlayback();
        clearOutput();
        release(state.media);
        state.media = media;
        state.crop = { zoom: 1, x: .5, y: .5 };
        render();
        dialog.querySelector('[data-share-action="next"]')?.focus();
      } catch (error) {
        release(media);
        if (state === session && request === token) message(error.message, true);
      }
    }

    const slider = (name, label, value, min, max, step) =>
      '<label class="share-slider"><span>' + label + '</span><input type="range" data-share-input="' + name +
      '" value="' + value + '" min="' + min + '" max="' + max + '" step="' + step + '"></label>';
    const toggle = (name, label, checked) =>
      '<label class="share-toggle"><span>' + label + '</span><input type="checkbox" data-share-input="' +
      name + '"' + (checked ? ' checked' : '') + '></label>';

    function chooseView() {
      const mini = isMiniTool();
      const type = state.type;
      const media = state.media;
      const fileKind = type === 'image' ? 'image/*' : type === 'video' ? 'video/*' : 'image/*,video/*';
      const nextDisabled = (type !== 'solid' && !media) || (type === 'solid' && state.kind === 'image');
      return '<div class="share-choose-grid">' +
        '<div class="share-stage"><canvas width="540" height="675" aria-label="所选素材的裁剪预览"></canvas></div>' +
        '<div class="share-material-options"><fieldset><legend>分享内容</legend><div class="share-choices">' +
        choice('月视图日历','kind','month',state.kind === 'month') +
        choice('单日日记','kind','diary',state.kind === 'diary',!state.diary) +
        choice('仅素材','kind','image',state.kind === 'image') + '</div></fieldset>' +
        '<fieldset><legend>选择素材</legend><div class="share-choices">' +
        choice('图片','type','image',type === 'image') +
        choice('视频','type','video',type === 'video',mini) +
        choice('Live 图','type','live',type === 'live',mini) +
        choice('使用纯色背景','type','solid',type === 'solid',state.kind === 'image') + '</div></fieldset>' +
        (mini ? '<p class="share-hint">小工具支持静态分享图。视频与 Live 图可在网页版编辑。</p>' :
          type === 'live' ? '<p class="share-hint">实况素材使用从相册导出的视频，也可一并选择封面照片。</p>' : '') +
        '<input data-share-file type="file" accept="' + fileKind + '"' + (type === 'live' ? ' multiple' : '') + ' hidden>' +
        (type === 'solid' ? '<div class="share-row">' + button('背景颜色', 'color', 'data-value="background"') + '</div>' :
          media ? '<div class="share-row">' + button('更换素材','replace') + button('移除素材','remove') + '</div>' : '') +
        (media ? '<details class="share-details" open><summary>裁剪与取景</summary>' +
          slider('zoom','缩放',state.crop.zoom,1,3,.01) +
          slider('cropX','左右取景',state.crop.x,0,1,.01) +
          slider('cropY','上下取景',state.crop.y,0,1,.01) + '</details>' : '') +
        (media?.video ? '<details class="share-details" open><summary>截取片段与封面</summary>' +
          '<p class="share-hint">动态最长 ' + maxClip + ' 秒。当前 <output data-share-clip>' + time(media.to - media.from) + '</output></p>' +
          slider('start','片段起点',media.from,0,Math.max(0,media.video.duration-.35),.05) +
          slider('end','片段终点',media.to,.35,media.video.duration,.05) +
          slider('cover','封面时间',media.coverTime,media.from,media.to,.05) + '</details>' : '') +
        '</div></div><footer class="share-footer">' + button('下一步','next','class="primary"' + (nextDisabled ? ' disabled' : '')) + '</footer>';
    }

    function contentControls() {
      if (state.kind === 'month') {
        return '<div class="share-controls"><fieldset><legend>日历语言</legend><div class="share-choices">' +
          choice('中文','language','zh',state.language === 'zh') + choice('English','language','en',state.language === 'en') +
          '</div></fieldset>' + toggle('circles','在日程日期画圈',state.circles) +
          toggle('holidays','显示节日',state.holidays) + toggle('terms','显示节气',state.terms) + '</div>';
      }
      if (state.kind === 'diary') {
        return '<div class="share-controls"><fieldset><legend>日期语言</legend><div class="share-choices">' +
          choice('中文','language','zh',state.language === 'zh') + choice('English','language','en',state.language === 'en') +
          '</div></fieldset>' + toggle('dateVisible','显示日期',state.dateVisible) +
          (state.diary.lunar ? toggle('lunar','显示农历',state.lunar) : '') +
          (state.diary.references.length ? '<fieldset class="share-references"><legend>已链接日程</legend>' +
            state.diary.references.map(({title},index) => '<label class="share-toggle share-reference"><span>' +
              escapeText(title) + '</span><input type="checkbox" data-share-input="reference" data-index="' + index + '"' +
              (!state.hiddenReferences[index] ? ' checked' : '') + '></label>').join('') + '</fieldset>' : '') + '</div>';
      }
      return '<p class="share-hint">现在只有选入的素材。返回上一步可以加上日历或日记。</p>';
    }

    function styleControls() {
      return '<div class="share-styles">' + [
        ['background','背景图','全幅素材','full'],
        ['postcard','明信片','上图下文','postcard'],
        ['polaroid','拍立得','照片白边','polaroid']
      ].map(([value, label, detail, sample]) =>
        choice('<span class="share-style-sample ' + sample + '" aria-hidden="true"></span><b>' + label +
          '</b><small>' + detail + '</small>', 'style', value, state.style === value)).join('') + '</div>';
    }

    function adjustmentControls() {
      if (state.kind === 'image') return '<div class="share-row">' + button('背景颜色','color','data-value="background"') + '</div>';
      return '<div class="share-controls"><div class="share-row">' +
        button('画布背景色','color','data-value="background"') +
        button(state.kind === 'month' ? '日历底板颜色' : '日记纸张颜色','color','data-value="panel"') + '</div>' +
        slider('alpha','底板透明度',state.alpha,0,1,.01) +
        (state.style === 'background' ? '<fieldset><legend>内容位置</legend><div class="share-choices">' +
          [['top','上方'],['center','居中'],['bottom','下方']].map(([value,label]) =>
            choice(label,'position',value,state.position === value)).join('') + '</div></fieldset>' : '') +
        '<fieldset><legend>字体</legend><div class="share-font-list">' +
        fonts[state.language].map(([key, name, note]) => choice('<span class="share-font-sample" style="font-family:Share-' + key +
          ',sans-serif">' + (state.language === 'zh' ? '十二月的小日历' : 'December 07') +
          '</span><span>' + name + '<small>' + note + '</small></span>', 'font', key, state.font === key)).join('') +
        '</div></fieldset></div>';
    }

    function editView() {
      const tabs = [['content','内容'],['style','样式'],['adjust','调整']];
      const current = state.tab;
      const panels = { content: contentControls, style: styleControls, adjust: adjustmentControls };
      const dynamic = Boolean(state.media?.video && videoMime());
      return '<div class="share-edit-grid"><div class="share-editor-visual">' +
        '<div class="share-stage"><canvas width="540" height="675" aria-label="当前分享图实时预览"></canvas></div>' +
        '<p class="share-hint" data-share-crop-warning hidden>日记过长，成品会按预览截取正文。</p>' +
        (state.media?.video ? '<div class="share-play-row">' + button('播放片段','play') + '</div>' : '') + '</div>' +
        '<div class="share-edit-controls"><nav aria-label="分享图编辑工具" class="share-tab-bar">' +
        tabs.map(([key,label]) => choice(label,'tab',key,current === key)).join('') + '</nav>' +
        '<section class="share-tool-panel" aria-label="' + tabs.find(([key]) => current === key)[1] + '">' + panels[current]() +
        '</section></div></div><footer class="share-footer">' + button('保存图片','save','class="' + (dynamic ? '' : 'primary') + '"') +
        (dynamic ? button('导出动态','dynamic','class="primary"') : button('发小红书','post')) +
        '</footer>';
    }

    function render(focus) {
      if (!state) return;
      color = null;
      const step = state.step;
      dialog.innerHTML = '<div class="share-shell"><header class="share-heading"><div>' +
        (step === 2 ? button('返回素材','back','class="share-back"') : '') +
        '<div class="share-step">0' + step + ' / 02</div><h2 id="share-dialog-title">' +
        (step === 1 ? '选择素材' : '编辑分享图') + '</h2></div>' +
        button('关闭','close','class="share-close" aria-label="关闭分享图编辑器"') +
        '</header><div class="share-main">' + (step === 1 ? chooseView() : editView()) + '</div>' +
        '<p role="status" aria-live="polite" data-share-status class="share-status"></p>' +
        button('取消取色','cancel-sample','class="share-sample-cancel" hidden') + '</div>';
      preview = dialog.querySelector('canvas');
      if (step === 2) {
        loadActiveFont();
        if (state.tab === 'adjust') {
          fonts[state.language].forEach(([key]) => fontStyles(key).catch(() => {}));
        }
      }
      draw();
      if (focus) dialog.querySelector(focus)?.focus();
    }

    function fontText() {
      if (state.kind === 'diary') {
        const diary = state.diary;
        return diary.date + diary.lunar + diary.text.slice(0, 600) + diary.references.map(item => item.title).join('');
      }
      return '0123456789年月日一二三四五六七八九十 January February March April May June July August September October November December Mon Tue Wed Thu Fri Sat Sun' +
        state.month.cells.filter(Boolean).flatMap(cell => cell.labels.map(label => label.shortName)).join('');
    }

    async function loadActiveFont() {
      if (!state || state.kind === 'image') return;
      const owner = state;
      const key = state.font;
      try {
        await fontStyles(key);
        if (document.fonts?.load) {
          const sample = fontText();
          await document.fonts.load('32px "Share-' + key + '"', sample);
        }
      } catch (error) {
        if (state === owner && state.font === key) message(error.message || '部分文字将使用系统字体。', true);
      } finally {
        if (state === owner && state.font === key) draw();
      }
    }

    function displayColor() {
      const tone = hex(color.h, color.s, color.v);
      const change = dialog.querySelector('[data-share-color-square]');
      change.style.backgroundColor = hex(color.h,1,1);
      change.querySelector('span').style.left = (color.s * 100) + '%';
      change.querySelector('span').style.top = ((1-color.v) * 100) + '%';
      dialog.querySelector('[data-share-tone]').style.backgroundColor = tone;
      dialog.querySelector('[data-share-color-code]').textContent = tone.toUpperCase();
      for (const [name,value] of [['hue',color.h],['saturation',color.s * 100],['brightness',color.v * 100]]) {
        dialog.querySelector('[data-share-input="' + name + '"]').value = value;
      }
      const wheel = dialog.querySelector('[data-share-color-wheel]');
      const ctx = wheel.getContext('2d');
      ctx.clearRect(0,0,160,160);
      for (let degree = 0; degree < 360; degree++) {
        ctx.beginPath();
        ctx.arc(80,80,62,degree * Math.PI / 180,(degree + 1.5) * Math.PI / 180);
        ctx.strokeStyle = hex(degree,1,1);
        ctx.lineWidth = 24;
        ctx.stroke();
      }
      const angle = color.h * Math.PI / 180;
      const x = 80 + 62 * Math.cos(angle);
      const y = 80 + 62 * Math.sin(angle);
      ctx.beginPath();
      ctx.arc(x,y,11,0,Math.PI * 2);
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 4;
      ctx.stroke();
      state[color.field] = tone;
      draw();
    }

    function colorPanel(field, from) {
      stopPlayback();
      color = { field, original: state[field], from, ...hsv(state[field]), picking: false };
      const panel = document.createElement('section');
      panel.className = 'share-color-panel';
      panel.dataset.shareColor = '';
      panel.setAttribute('aria-label', field === 'panel' ? '调整底板颜色' : '调整背景颜色');
      panel.innerHTML = '<div class="share-color-card"><header><h3>' +
        (field === 'panel' ? '底板颜色' : '背景颜色') + '</h3><div><i data-share-tone></i><output data-share-color-code></output></div></header>' +
        '<div class="share-color-pickers"><canvas data-share-color-wheel width="160" height="160" aria-hidden="true"></canvas>' +
        '<div data-share-color-square aria-hidden="true"><span></span></div></div>' +
        '<div class="share-color-access">' + slider('hue','色相',color.h,0,359,1) +
        slider('saturation','鲜艳程度',color.s*100,0,100,1) + slider('brightness','明暗',color.v*100,0,100,1) + '</div>' +
        '<div class="share-palette">' + pickColors.map(value => button('<i style="background:' + value + '"></i>','swatch','data-value="' +
          value + '" aria-label="使用颜色 ' + value + '"')).join('') + '</div>' +
        (mediaEl() ? button('从素材取色','eyedrop') : '') +
        '<div class="share-color-actions">' + button('取消','cancel-color') + button('使用颜色','confirm-color','class="primary"') +
        '</div></div>';
      dialog.querySelector('.share-shell').append(panel);
      dialog.querySelector('.share-main').inert = true;
      panel.querySelector('[data-share-action="cancel-color"]').focus();
      displayColor();
    }

    function finishColor(keep) {
      if (!color) return;
      const { field, original, from } = color;
      if (!keep) state[field] = original;
      dialog.querySelector('[data-share-color]').remove();
      dialog.querySelector('[data-share-action="cancel-sample"]').hidden = true;
      dialog.querySelector('.share-shell').classList.remove('share-sampling');
      dialog.querySelector('.share-main').inert = false;
      color = null;
      draw();
      message('');
      from.focus();
    }

    function pickerPointer(event) {
      const wheel = event.target.closest('[data-share-color-wheel]');
      const square = event.target.closest('[data-share-color-square]');
      if (!color || (!wheel && !square)) return;
      if (event.type === 'pointerdown') {
        event.preventDefault();
        (wheel || square).setPointerCapture?.(event.pointerId);
      }
      if (event.type === 'pointermove' && !event.buttons) return;
      const box = (wheel || square).getBoundingClientRect();
      const x = clamp((event.clientX - box.left) / box.width, 0, 1);
      const y = clamp((event.clientY - box.top) / box.height, 0, 1);
      if (wheel) color.h = (Math.atan2(y - .5, x - .5) * 180 / Math.PI + 360) % 360;
      else { color.s = x; color.v = 1 - y; }
      displayColor();
    }

    async function clipInput(name, value) {
      const media = state.media;
      if (name === 'start') media.from = clamp(value, 0, media.video.duration - .35);
      if (name === 'end') media.to = clamp(value, .35, media.video.duration);
      if (name === 'start') media.to = clamp(media.to, media.from + .35, Math.min(media.from + maxClip, media.video.duration));
      if (name === 'end') media.from = clamp(media.from, Math.max(0, media.to - maxClip), media.to - .35);
      if (name === 'cover' && media.cover) media.cover = null;
      media.coverTime = clamp(name === 'cover' ? value : media.coverTime, media.from, media.to);
      const controls = dialog.querySelectorAll('[data-share-input]');
      for (const control of controls) {
        if (control.dataset.shareInput === 'start') control.value = media.from;
        if (control.dataset.shareInput === 'end') control.value = media.to;
        if (control.dataset.shareInput === 'cover') {
          control.min = media.from;
          control.max = media.to;
          control.value = media.coverTime;
        }
      }
      dialog.querySelector('[data-share-clip]').textContent = time(media.to - media.from);
      const job = ++coverRequest;
      try {
        await seek(media.video, media.coverTime);
        if (job === coverRequest) draw();
      } catch (error) {
        if (job === coverRequest) message(error.message, true);
      }
    }

    async function play() {
      if (!state.media?.video) return;
      const media = state.media;
      const control = dialog.querySelector('[data-share-action="play"]');
      if (playback) {
        stopPlayback();
        await seek(media.video, media.coverTime);
        control.textContent = '播放片段';
        draw();
        return;
      }
      playback = true;
      control.textContent = '暂停';
      await seek(media.video, media.from);
      await media.video.play();
      const tick = () => {
        if (!playback) return;
        draw();
        if (media.video.currentTime >= media.to || media.video.ended) {
          stopPlayback();
          control.textContent = '播放片段';
          seek(media.video, media.coverTime).then(draw).catch(() => {});
        } else frame = requestAnimationFrame(tick);
      };
      tick();
    }

    function blobOf(image) {
      return new Promise((resolve, reject) =>
        image.toBlob(blob => blob ? resolve(blob) : reject(Error('导出失败，请重试。')), 'image/png'));
    }

    function saveBrowserFile(file) {
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = file.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    }

    async function exportImage(action) {
      await loadActiveFont();
      const image = canvas();
      image.width = painter.width;
      image.height = painter.height;
      if (state.media?.video && !state.media.cover) await seek(state.media.video, state.media.coverTime);
      painter.paint(image, state, state.media?.cover || mediaEl());
      if (isMiniTool()) {
        const bridge = mediaBridge();
        const data = image.toDataURL('image/png');
        if (action === 'save' && bridge?.saveImageToPhotosAlbum) {
          const response = await bridge.saveImageToPhotosAlbum({ filePath: data });
          if (response?.errMsg && !response.errMsg.endsWith(':ok')) throw Error('保存失败，请检查相册权限。');
          message('已保存到相册。');
        } else if (action === 'post' && bridge?.postNote) {
          const response = await bridge.postNote({ pageType: 'photo_publish', mediaInfo: { image_resources: [{url:data}] } });
          if (response?.errMsg && !response.errMsg.endsWith(':ok')) throw Error('未完成分享，可重新打开发布页。');
          message('已返回分享图。');
        } else throw Error('请在支持保存和发笔记的小红书 App 中打开。');
        return;
      }
      const file = new File([await blobOf(image)], '万事历分享图.png', { type: 'image/png' });
      if (action === 'post' && navigator.canShare?.({files:[file]})) {
        await navigator.share({files:[file]});
        message('已打开系统分享。');
      } else {
        saveBrowserFile(file);
        message(action === 'post' ? '已下载图片，可打开小红书上传。' : '已下载图片。');
      }
    }

    async function exportDynamic() {
      await loadActiveFont();
      const mime = videoMime();
      if (!mime) throw Error('当前浏览器无法导出动态，可保存封面图片。');
      const { video, from, to, coverTime } = state.media;
      const surface = canvas();
      surface.width = 720;
      surface.height = 900;
      await seek(video, from);
      painter.paint(surface, state, video);
      const stream = surface.captureStream(24);
      let recorder;
      let handle = 0, timer = 0;
      try {
        recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 3500000 });
        const chunks = [];
        const file = new Promise((resolve,reject) => {
          recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
          recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType || mime }));
          recorder.onerror = () => reject(Error('录制中断，请重新导出。'));
        });
        file.catch(() => {});
        recorder.start();
        await video.play();
        timer = setTimeout(() => {
          if (recorder.state === 'recording') recorder.stop();
        }, (to - from + 4) * 1000);
        const step = () => {
          painter.paint(surface, state, video);
          if (recorder.state !== 'recording') return;
          if (video.currentTime >= to || video.ended) recorder.stop();
          else handle = requestAnimationFrame(step);
        };
        step();
        const blob = await file;
        if (!blob.size) throw Error('没有生成视频，请重试。');
        const ext = mime.startsWith('video/mp4') ? 'mp4' : 'webm';
        const outputFile = new File([blob], '万事历动态.' + ext, {type:mime.split(';')[0]});
        outputUrl = URL.createObjectURL(outputFile);
        const footer = dialog.querySelector('.share-footer');
        const link = document.createElement('a');
        link.className = 'share-download';
        link.dataset.shareResult = '';
        link.href = outputUrl;
        link.download = outputFile.name;
        link.textContent = '下载动态';
        footer.append(link);
        message('动态已生成（静音），可下载后分享到支持此格式的应用。');
      } finally {
        clearTimeout(timer);
        cancelAnimationFrame(handle);
        if (recorder?.state === 'recording') recorder.stop();
        stream.getTracks().forEach(track => track.stop());
        video.pause();
        await seek(video, coverTime);
        draw();
      }
    }

    async function deliver(action) {
      if (busy) return;
      busy = true;
      stopPlayback();
      clearOutput();
      const buttons = [...dialog.querySelectorAll('button,input')].filter(control => !control.disabled);
      buttons.forEach(control => { control.disabled = true; });
      message(action === 'dynamic' ? '正在合成动态，请保持此页面在前台…' : '正在生成分享图…');
      try {
        if (action === 'dynamic') await exportDynamic();
        else await exportImage(action);
      } catch (error) {
        message(error.name === 'AbortError' ? '已取消分享。' : error.message || '生成失败，请重试。', error.name !== 'AbortError');
      } finally {
        buttons.forEach(control => { control.disabled = false; });
        busy = false;
      }
    }

    dialog.addEventListener('input', event => {
      const input = event.target;
      const name = input.dataset.shareInput;
      if (!state || !name || busy) return;
      const value = Number(input.value);
      if (color && ['hue','saturation','brightness'].includes(name)) {
        color[{hue:'h',saturation:'s',brightness:'v'}[name]] = name === 'hue' ? value : value / 100;
        displayColor();
        return;
      }
      clearOutput();
      if (name === 'zoom' || name === 'cropX' || name === 'cropY') {
        state.crop[{zoom:'zoom',cropX:'x',cropY:'y'}[name]] = value;
      } else if (['start','end','cover'].includes(name)) {
        clipInput(name,value);
        return;
      } else if (name === 'alpha') state.alpha = value;
      else if (name === 'reference') state.hiddenReferences[Number(input.dataset.index)] = !input.checked;
      else state[name] = input.checked;
      draw();
    });
    dialog.addEventListener('change', event => {
      if (event.target.matches('[data-share-file]')) readFiles(event.target.files);
    });
    dialog.addEventListener('pointerdown', pickerPointer);
    dialog.addEventListener('pointermove', pickerPointer);

    dialog.addEventListener('click', event => {
      if (!state || busy) return;
      if (color?.picking && event.target === preview) {
        const box = preview.getBoundingClientRect();
        painter.paint(small,state,mediaEl(),true);
        const x = clamp(Math.floor((event.clientX-box.left) / box.width * small.width),0,small.width-1);
        const y = clamp(Math.floor((event.clientY-box.top) / box.height * small.height),0,small.height-1);
        const pixel = small.getContext('2d').getImageData(x,y,1,1).data;
        const sampled = '#' + [...pixel].slice(0,3).map(channel => channel.toString(16).padStart(2,'0')).join('');
        Object.assign(color,hsv(sampled),{picking:false});
        dialog.querySelector('[data-share-color]').hidden = false;
        dialog.querySelector('[data-share-action="cancel-sample"]').hidden = true;
        dialog.querySelector('.share-shell').classList.remove('share-sampling');
        displayColor();
        dialog.querySelector('[data-share-action="confirm-color"]').focus();
        message('');
        return;
      }
      const control = event.target.closest('[data-share-action]');
      if (!control) return;
      const action = control.dataset.shareAction;
      const value = control.dataset.value;
      if (color) {
        if (action === 'cancel-color' || action === 'confirm-color') {
          clearOutput();
          finishColor(action === 'confirm-color');
        } else if (action === 'cancel-sample') {
          color.picking = false;
          dialog.querySelector('[data-share-color]').hidden = false;
          dialog.querySelector('[data-share-action="cancel-sample"]').hidden = true;
          dialog.querySelector('.share-shell').classList.remove('share-sampling');
          dialog.querySelector('.share-main').inert = true;
          dialog.querySelector('[data-share-action="cancel-color"]').focus();
          message('');
          draw();
        } else if (action === 'swatch') {
          Object.assign(color,hsv(value));
          displayColor();
        } else if (action === 'eyedrop') {
          color.picking = true;
          dialog.querySelector('[data-share-color]').hidden = true;
          dialog.querySelector('[data-share-action="cancel-sample"]').hidden = false;
          dialog.querySelector('.share-main').inert = false;
          dialog.querySelector('.share-shell').classList.add('share-sampling');
          message('点一下素材画面即可取色。');
          draw();
        }
        return;
      }
      if (action === 'close') { dialog.close(); return; }
      if (action === 'replace') { dialog.querySelector('[data-share-file]').click(); return; }
      if (['save','post','dynamic'].includes(action)) { deliver(action); return; }
      if (action === 'play') { play().catch(error => { stopPlayback(); message(error.message,true); control.textContent='播放片段'; }); return; }
      if (action === 'color') { colorPanel(value,control); return; }
      if (action === 'type' && value === state.type) {
        if (value !== 'solid') dialog.querySelector('[data-share-file]').click();
        return;
      }
      stopPlayback();
      clearOutput();
      if (action === 'type') { resetMedia(value); selectType(value); return; }
      if (action === 'remove') resetMedia(state.kind === 'image' ? 'image' : 'solid');
      if (action === 'kind') {
        state.kind = value;
        if (state.kind === 'image' && state.type === 'solid') resetMedia('image');
      }
      if (action === 'next') state.step = 2;
      if (action === 'back') state.step = 1;
      if (['style','tab','position','font','language'].includes(action)) state[action] = value;
      if (action === 'language') state.font = fonts[value][0][0];
      render('[data-share-action="' + action + '"][data-value="' + (value || '') + '"]');
      if (action === 'next' || action === 'back') dialog.querySelector('#share-dialog-title').setAttribute('tabindex','-1');
      if (action === 'next' || action === 'back') dialog.querySelector('#share-dialog-title').focus();
    });

    dialog.addEventListener('cancel', event => {
      if (busy || color) event.preventDefault();
      if (color) {
        dialog.querySelector('.share-shell').classList.remove('share-sampling');
        finishColor(false);
      }
    });
    dialog.addEventListener('close', () => {
      ++request;
      ++coverRequest;
      stopPlayback();
      clearOutput();
      release(state?.media);
      state = null;
      preview = null;
      color = null;
      dialog.textContent = '';
    });

    return {
      open(kind, day) {
        if (dialog.open) return;
        const data = getData(day);
        if (kind === 'diary' && !data.diary) return;
        state = { ...data, kind, step:1, type:'solid', style:'background', tab:'content', position:'bottom',
          language:'zh', font:fonts.zh[0][0], background:pickColors[0], panel:'#f7f5ee', alpha:.93,
          circles:true, holidays:true, terms:true, dateVisible:true, lunar:true, hiddenReferences:{},
          crop:{zoom:1,x:.5,y:.5}, media:null };
        render();
        dialog.showModal();
      }
    };
  };
})();
