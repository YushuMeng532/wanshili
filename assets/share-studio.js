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

  window.WanshiliShare = function ({ dialog, getData }) {
    const painter = window.WanshiliShareCanvas;
    const motion = window.WanshiliShareMotion;
    let state, preview, color, frame = 0, busy = false, request = 0;
    let coverRequest = 0, playback = false;
    const small = canvas();
    small.width = 360;
    small.height = 450;

    const mediaEl = () => {
      const media = state && state.media;
      return media && (media.video && (playback || busy || !media.cover) ? media.video : media.cover || media.image);
    };

    function draw() {
      if (!state || !preview) return;
      fitPreview();
      const shortened = painter.paint(preview, state, mediaEl(), state.step === 1 || Boolean(color?.picking));
      const warning = dialog.querySelector('[data-share-crop-warning]');
      if (warning) warning.hidden = !shortened;
    }

    function fitPreview() {
      const size = painter.outputSize(state,540);
      if (preview.width !== size.width || preview.height !== size.height) {
        preview.width = size.width;
        preview.height = size.height;
      }
    }

    function stage(label) {
      return '<div class="share-stage"><canvas data-share-preview tabindex="0" aria-label="' + label +
        '，用方向键移动，按加号或减号缩放"></canvas></div>';
    }

    function dimensionsControls() {
      return '<fieldset class="share-dimensions"><legend>尺寸</legend><div class="share-choices">' +
        [['portrait','3:4'],['landscape','4:3'],['square','1:1'],['free','自由']].map(([value,label]) =>
          choice(label,'ratio',value,state.ratio === value)).join('') + '</div>' +
        (state.ratio === 'free' ? '<div class="share-free-size"><label>宽<input data-share-width type="number" min="480" max="1920" value="' +
          state.freeSize[0] + '"></label><label>高<input data-share-height type="number" min="480" max="1920" value="' +
          state.freeSize[1] + '"></label>' + button('应用','free-size') + '</div>' : '') + '</fieldset>';
    }

    function useMediaSize(media) {
      if (state.freeSizeEdited) return;
      const source = media.video || media.image;
      const width = source.videoWidth || source.naturalWidth;
      const height = source.videoHeight || source.naturalHeight;
      const scale = 1440 / Math.max(width,height);
      const dimension = value => clamp(Math.round(value * scale),480,1920);
      state.freeSize = [dimension(width),dimension(height)];
    }

    function movablePanel() {
      return state.step === 2 && state.style === 'background' && state.kind !== 'image';
    }

    function stageTools() {
      const hasMedia = Boolean(mediaEl());
      const item = state.kind === 'month' ? '日历' : '日记';
      if (!hasMedia && !movablePanel()) return '';
      return '<div class="share-stage-tools">' +
        (movablePanel() && hasMedia ? '<div class="share-choices" aria-label="移动对象">' +
          choice('移动素材','layer','media',state.layer === 'media') +
          choice('移动' + item,'layer','panel',state.layer === 'panel') + '</div>' : '') +
        (hasMedia && state.layer !== 'panel' ? '<div class="share-zoom" aria-label="素材缩放">' +
          button('−','zoom-out','aria-label="缩小素材"') + button('+','zoom-in','aria-label="放大素材"') + '</div>' : '') +
        '</div><p class="share-hint">' + (movablePanel() && (!hasMedia || state.layer === 'panel')
          ? '拖动画布里的' + item + '调整位置。'
          : '单指拖动取景，双指缩放素材。') + '</p>';
    }

    const pointers = new Map();
    let gesture;

    function point(event) {
      const bounds = preview.getBoundingClientRect();
      const box = painter.geometry(state,state.step === 1);
      return { x:(event.clientX-bounds.left)/bounds.width*box.width,
        y:(event.clientY-bounds.top)/bounds.height*box.height };
    }

    function touchCenter(previousLayer) {
      const [first,second] = [...pointers.values()];
      if (!second) return {...first,gap:0,layer:previousLayer};
      return { x:(first.x+second.x)/2,y:(first.y+second.y)/2,
        gap:Math.hypot(first.x-second.x,first.y-second.y),layer:'media' };
    }

    function movePanel(dx,dy) {
      const { panel } = painter.geometry(state);
      if (!panel) return;
      if (panel.travelX > 0) state.panelPosition.x = clamp(state.panelPosition.x+dx/panel.travelX,0,1);
      if (panel.travelY > 0) state.panelPosition.y = clamp(state.panelPosition.y+dy/panel.travelY,0,1);
    }

    function moveMedia(previous,next,factor = 1) {
      const source = mediaEl();
      if (!source) return;
      const { photo } = painter.geometry(state,state.step === 1);
      const sw = source.videoWidth || source.naturalWidth;
      const sh = source.videoHeight || source.naturalHeight;
      if (!(sw && sh)) return;
      const fit = Math.max(photo.w/sw,photo.h/sh);
      const oldZoom = state.crop.zoom;
      const zoom = clamp(oldZoom*factor,1,5);
      const anchor = (p,n,origin,length,available,alignment) => {
        const oldExcess = length*oldZoom-available;
        const newExcess = length*zoom-available;
        if (newExcess <= .001) return .5;
        const pixel = (p-origin+oldExcess*alignment)/oldZoom;
        return clamp((origin+pixel*zoom-n)/newExcess,0,1);
      };
      state.crop = {zoom,
        x:anchor(previous.x,next.x,photo.x,sw*fit,photo.w,state.crop.x),
        y:anchor(previous.y,next.y,photo.y,sh*fit,photo.h,state.crop.y)};
    }

    function toolbarZoom(factor) {
      const { photo } = painter.geometry(state,state.step === 1);
      const middle = {x:photo.x+photo.w/2,y:photo.y+photo.h/2};
      moveMedia(middle,middle,factor);
      draw();
    }

    function startGesture(event) {
      if (event.target !== preview || busy || color || event.button > 0) return;
      if (!mediaEl() && !movablePanel()) return;
      const start = point(event);
      const layer = movablePanel() && (!mediaEl() || state.layer === 'panel') ? 'panel' : 'media';
      if (layer === 'panel') {
        const { panel } = painter.geometry(state);
        if (start.x < panel.x || start.x > panel.x+panel.w || start.y < panel.y || start.y > panel.y+panel.h) return;
      }
      pointers.set(event.pointerId,start);
      gesture = touchCenter(layer);
      preview.setPointerCapture?.(event.pointerId);
      event.preventDefault();
    }

    function updateGesture(event) {
      if (!pointers.has(event.pointerId) || !gesture || !preview || busy) return;
      pointers.set(event.pointerId,point(event));
      const next = touchCenter(gesture.layer);
      if (next.layer === 'panel') movePanel(next.x-gesture.x,next.y-gesture.y);
      else moveMedia(gesture,next,gesture.gap && next.gap ? next.gap/gesture.gap : 1);
      gesture = next;
      draw();
    }

    function endGesture(event) {
      pointers.delete(event.pointerId);
      gesture = pointers.size && gesture ? touchCenter(gesture.layer) : null;
    }

    dialog.addEventListener('pointerdown',startGesture);
    dialog.addEventListener('pointermove',updateGesture);
    for (const name of ['pointerup','pointercancel','lostpointercapture']) dialog.addEventListener(name,endGesture);
    dialog.addEventListener('keydown',event => {
      if (event.target !== preview || color || busy) return;
      if (event.key === '+' || event.key === '=' || event.key === '-') {
        if (mediaEl()) toolbarZoom(event.key === '-' ? 1/1.18 : 1.18);
        event.preventDefault();
        return;
      }
      const shift = {ArrowLeft:[-20,0],ArrowRight:[20,0],ArrowUp:[0,-20],ArrowDown:[0,20]}[event.key];
      if (!shift || (!mediaEl() && !movablePanel())) return;
      event.preventDefault();
      if (movablePanel() && (!mediaEl() || state.layer === 'panel')) movePanel(...shift);
      else moveMedia({x:0,y:0},{x:shift[0],y:shift[1]});
      draw();
    });

    function message(text, isError = false) {
      const status = dialog.querySelector('[data-share-status]');
      if (!status) return;
      status.textContent = text;
      status.classList.toggle('share-error', isError);
    }

    function releaseVideo(video) {
      video.pause();
      video.removeAttribute('src');
      video.load();
    }

    function release(media) {
      if (!media) return;
      if (media.video) releaseVideo(media.video);
      media.urls.forEach(url => URL.revokeObjectURL(url));
    }

    function stopPlayback() {
      playback = false;
      cancelAnimationFrame(frame);
      if (state?.media?.video) state.media.video.pause();
      const playButton=dialog.querySelector('[data-share-action="play"]');
      if(playButton)playButton.textContent=playButton.dataset.playLabel;
    }

    function resetMedia(type) {
      ++request;
      stopPlayback();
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

    const isVideo = file => file.type.startsWith('video/') || /\.(mp4|mov|webm|m4v|3gp)$/i.test(file.name);
    const isImage = file => file.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|heic|heif|avif)$/i.test(file.name);

    function readFile(blob, method = 'readAsArrayBuffer') {
      return new Promise((resolve,reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.onabort = () => reject(new DOMException('已取消读取。','AbortError'));
        reader[method](blob);
      });
    }

    async function photoFormat(file) {
      const bytes = new Uint8Array(await readFile(file.slice(0,12)));
      if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpeg';
      if ([137,80,78,71,13,10,26,10].every((byte,index) => bytes[index] === byte)) return 'png';
      if (String.fromCharCode(...bytes.slice(0,4)) === 'RIFF' &&
          String.fromCharCode(...bytes.slice(8,12)) === 'WEBP') return 'webp';
      return '';
    }

    async function embeddedMotion(photo) {
      if (!photo || photo.size > 45*1024*1024) return null;
      const metadata = await readFile(photo.slice(0,512*1024),'readAsText');
      const enabled = metadata.match(/\bMotionPhoto\s*=\s*["'](\d+)["']/);
      if (enabled && enabled[1] !== '1') return null;
      const items = metadata.match(/<[^<>]{1,1024}>/g) || [];
      const videoItem = items.find(item => /\bSemantic\s*=\s*["']MotionPhoto["']/.test(item));
      const length = videoItem ? videoItem.match(/\bLength\s*=\s*["'](\d+)["']/) :
        enabled ? null : metadata.match(/\bMicroVideoOffset\s*=\s*["'](\d+)["']/);
      const bytes = Number(length?.[1]);
      if (!Number.isSafeInteger(bytes) || bytes < 128 || bytes >= photo.size) return null;
      const start = photo.size-bytes;
      const header = new Uint8Array(await readFile(photo.slice(start,start+8)));
      if (String.fromCharCode(...header.slice(4,8)) !== 'ftyp') return null;
      return photo.slice(start,photo.size,'video/mp4');
    }

    async function loadCover(file,url) {
      if (file.size > 45*1024*1024) throw Error('请选择小于 45 MB 的图片。');
      const image = new Image();
      try {
        await mediaReady(image,'load',() => { image.src = url(file); });
        return image;
      } catch {
        throw Error('当前设备读不出这张照片。请换一张 JPG 或 PNG，或补选从相册导出的视频。');
      }
    }

    function createVideo() {
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.setAttribute('playsinline','');
      video.setAttribute('webkit-playsinline','');
      video.preload = 'auto';
      return video;
    }

    async function openDataVideo(file) {
      if (file.size > 12*1024*1024) throw Error('视频过大，无法重新载入此片段。');
      const type = file.type.startsWith('video/') ? file.type :
        /\.mov$/i.test(file.name || '') ? 'video/quicktime' : 'video/mp4';
      const data = await readFile(new Blob([file],{type}),'readAsDataURL');
      const video = createVideo();
      try {
        await mediaReady(video,'loadeddata',() => { video.src = data; });
        return video;
      } catch (error) { releaseVideo(video); throw error; }
    }

    async function loadVideo(file,url) {
      if (file.size > 150*1024*1024) throw Error('请选择小于 150 MB 的视频。');
      const video = createVideo();
      try {
        try {
          await mediaReady(video,'loadeddata',() => { video.src = url(file); });
        } catch (error) {
          const bridge = mediaBridge();
          if (!isMiniTool() || !bridge?.writeTempFile || file.size > 8*1024*1024 ||
              !(/\.mp4$/i.test(file.name || '') || file.type === 'video/mp4')) throw error;
          const source = await bridge.writeTempFile({data:await readFile(new Blob([file],{type:'video/mp4'}),'readAsDataURL')});
          if (!source?.filePath) throw error;
          await mediaReady(video,'loadeddata',() => { video.src = source.filePath; });
        }
        if (!Number.isFinite(video.duration) || video.duration < .35) throw Error('请选择至少 0.35 秒的视频。');
        return video;
      } catch (error) {
        releaseVideo(video);
        throw error;
      }
    }

    async function readFiles(files, attachVideo = false) {
      if (!files.length || !state) return;
      const session = state;
      const token = ++request;
      const { type, media: previous } = session;
      let live = type === 'live';
      const media = { urls: [] };
      const url = file => {
        const objectURL = URL.createObjectURL(file);
        media.urls.push(objectURL);
        return objectURL;
      };
      const accepts = () => state === session && request === token;
      let videoFile = type !== 'image' && files.find(isVideo);
      const imageFile = type === 'video' ? null : attachVideo ? previous?.imageFile :
        files.find(isImage) || files.find(file => !isVideo(file) && (!file.type || file.type === 'application/octet-stream'));
      message('正在载入素材…');
      try {
        if (!(videoFile || imageFile)) throw Error(type === 'video' || attachVideo ? '请选择一段视频。' : '请选择一张图片或实况视频。');
        if (attachVideo && !videoFile) throw Error('请选择相册导出的 MP4 或 MOV 视频。');

        let image, photoError, videoError;
        if (imageFile) {
          try { image = await loadCover(imageFile,url); }
          catch (error) { photoError = error; }
        }
        if (!accepts()) { release(media); return; }

        if (image) media.imageFormat = await photoFormat(imageFile);
        if (!videoFile && (live || media.imageFormat === 'jpeg')) {
          videoFile = await embeddedMotion(imageFile).catch(() => null);
          live = live || Boolean(videoFile);
        }
        if (videoFile) {
          try { media.video = await loadVideo(videoFile,url); }
          catch (error) { videoError = error; }
        }
        if (!accepts()) { release(media); return; }
        if (attachVideo && !media.video) throw videoError;
        if (!media.video && !image) throw videoError || photoError || Error('暂时无法读取素材。');

        if (media.video) {
          media.videoFile = videoFile;
          media.from = 0;
          media.to = Math.min(media.video.duration,maxClip);
          media.coverTime = 0;
          media.cover = image;
        } else media.image = image;
        media.imageFile = image ? imageFile : null;
        stopPlayback();
        release(previous);
        state.media = media;
        if (live) state.type = 'live';
        if (!attachVideo || !previous) {
          useMediaSize(media);
          state.crop = {zoom:1,x:.5,y:.5};
        }
        render();
        const next = dialog.querySelector('[data-share-action="next"]');
        (next || dialog.querySelector('[data-share-action="save"]'))?.focus();
        if (live && !media.video && videoError) message('动态片段未能播放，已保留封面。可以补选 MP4 视频。');
        else if (live && media.video && photoError) message('封面未能读取，已用视频画面作为封面。');
        else if (live && media.video) message('实况片段已载入。');
      } catch (error) {
        release(media);
        if (accepts()) message(error?.message || '无法读取动态片段，已保留原素材。',true);
      }
    }

    function liveVideoPicker() {
      return '<input data-share-live-video type="file" accept="video/*" hidden>';
    }

    function liveCoverNotice() {
      return '<p class="share-hint" data-share-live-cover>相册只提供了静态画面。补选动态片段后可预览完整实况。</p>';
    }


    const slider = (name, label, value, min, max, step) =>
      '<label class="share-slider"><span>' + label + '</span><input type="range" data-share-input="' + name +
      '" value="' + value + '" min="' + min + '" max="' + max + '" step="' + step + '"></label>';
    const toggle = (name, label, checked) =>
      '<label class="share-toggle"><span>' + label + '</span><input type="checkbox" data-share-input="' +
      name + '"' + (checked ? ' checked' : '') + '></label>';

    function chooseView() {
      const type = state.type;
      const media = state.media;
      const fileKind = type === 'image' ? 'image/*' : type === 'video' ? 'video/*' : 'image/*,video/*';
      const nextDisabled = (type !== 'solid' && !media) || (type === 'solid' && state.kind === 'image');
      return '<div class="share-choose-grid">' +
        '<div>' + stage('所选素材的裁剪预览') + stageTools() + '</div>' +
        '<div class="share-material-options"><fieldset><legend>分享内容</legend><div class="share-choices">' +
        choice('月视图日历','kind','month',state.kind === 'month') +
        choice('单日日记','kind','diary',state.kind === 'diary',!state.diary) +
        choice('仅素材','kind','image',state.kind === 'image') + '</div></fieldset>' +
        '<fieldset><legend>选择素材</legend><div class="share-choices">' +
        choice('图片','type','image',type === 'image') +
        choice('视频','type','video',type === 'video') +
        choice('Live 图','type','live',type === 'live') +
        choice('使用纯色背景','type','solid',type === 'solid',state.kind === 'image') + '</div></fieldset>' +
        (type === 'live' ? liveVideoPicker() +
          (media && !media.video ? liveCoverNotice() : '') : '') +
        (type === 'live' && media?.video ? '<input data-share-cover-file type="file" accept="image/*" hidden>' : '') +
        '<input data-share-file type="file" accept="' + fileKind + '"' + (type === 'live' ? ' multiple' : '') + ' hidden>' +
        (type === 'solid' ? '<div class="share-row">' + button('背景颜色','color','data-value="background"') + '</div>' :
          '<div class="share-row">' +
          (media ? button('更换素材','replace') : button('选择文件','replace')) +
          (type === 'live' && !media?.video ? button(media ? '补选视频' : '从相册选视频','add-live-video') : '') +
          (type === 'live' && media?.video ? button('选封面图片','replace-cover') : '') +
          (media ? button('移除素材','remove') : '') + '</div>') +
        dimensionsControls() +
        (media?.video ? '<details class="share-details" open><summary>' + (type === 'live' ? '截取片段与封面' : '截取片段') + '</summary>' +
          '<p class="share-hint">动态最长 ' + maxClip + ' 秒。当前 <output data-share-clip>' + time(media.to - media.from) + '</output></p>' +
          slider('start','片段起点',media.from,0,Math.max(0,media.video.duration-.35),.05) +
          slider('end','片段终点',media.to,.35,media.video.duration,.05) +
          (type === 'live' ? slider('cover','封面时间',media.coverTime,media.from,media.to,.05) : '') + '</details>' : '') +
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
        ['postcard','明信片','素材与内容拼接','postcard'],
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
            choice(label,'position',value,state.panelPosition.y === {top:0,center:.5,bottom:1}[value])).join('') + '</div></fieldset>' : '') +
        '<fieldset><legend>字体</legend><div class="share-font-list">' +
        fonts[state.language].map(([key, name, note]) => choice('<span class="share-font-sample" style="font-family:Share-' + key +
          ',sans-serif">' + (state.language === 'zh' ? '十二月的小日历' : 'December 07') +
          '</span><span>' + name + '<small>' + note + '</small></span>', 'font', key, state.font === key)).join('') +
        '</div></fieldset></div>';
    }

    function saveOptions() {
      const mini = isMiniTool();
      if (state.type === 'live') {
        return { issue: mini ? '小红书小工具暂不支持将实况照片保存到相册。' : '网页版暂不支持将编辑后的实况照片存入相册。' };
      }
      if (state.type === 'video') {
        if (mini) return { issue: '小红书小工具暂不支持将视频保存到相册。' };
        const file = state.media?.videoFile;
        const name = file?.name.toLowerCase() || '';
        const format = name.endsWith('.mp4') || (!name.includes('.') && file?.type === 'video/mp4') ? 'mp4' :
          name.endsWith('.webm') || (!name.includes('.') && file?.type === 'video/webm') ? 'webm' : '';
        if (!format) return { issue: '网页版暂只支持按 MP4 或 WebM 原格式保存视频。' };
        return motion.supports(format) ? { video: format } : { issue: '当前浏览器无法按原格式保存这段视频。' };
      }
      const format = state.media ? state.media.imageFormat : 'png';
      if (!format) return { issue: '暂不支持按原格式保存这张图片。可选择 JPG、PNG 或 WebP。' };
      if (mini && !mediaBridge()?.saveImageToPhotosAlbum) return { issue: '请在支持保存到相册的小红书 App 中打开。' };
      return { image: format };
    }

    function editView(options) {
      const tabs = [['content','内容'],['style','样式'],['adjust','调整']];
      const { tab:current, media, type } = state;
      const panels = { content: contentControls, style: styleControls, adjust: adjustmentControls };
      const live = type === 'live';
      return '<div class="share-edit-grid"><div class="share-editor-visual">' +
        (media?.video || live ? '<div class="share-media-bar">' +
          (media?.video ? button(live ? '播放实况' : '播放片段','play','data-play-label="' + (live ? '播放实况' : '播放片段') + '"') :
            liveVideoPicker() + button('补选动态片段','add-live-video')) +
          (live && media?.video ? '<input data-share-cover-file type="file" accept="image/*" hidden>' +
            button('更换封面','replace-cover') : '') + '</div>' : '') +
        stage('当前分享图实时预览') + stageTools() +
        '<p class="share-hint share-crop-notice" data-share-crop-warning hidden>日记过长，成品会按预览截取正文。</p></div>' +
        '<div class="share-edit-controls">' +
        (options.issue ? '<p id="share-save-restriction" class="share-save-restriction">' + options.issue + '</p>' : '') +
        '<section class="share-tool-panel" aria-label="' + tabs.find(([key]) => current === key)[1] +
        '" data-share-panel="' + current + '">' + panels[current]() + '</section>' +
        '<nav aria-label="分享图编辑工具" class="share-tab-bar">' +
        tabs.map(([key,label]) => choice(label,'tab',key,current === key)).join('') + '</nav></div></div>';
    }

    function render(focus) {
      if (!state) return;
      color = null;
      pointers.clear();
      gesture = null;
      const step = state.step;
      const editing = step === 2;
      const previousPanel = dialog.querySelector('[data-share-panel="' + state.tab + '"]');
      const toolScroll = previousPanel?.scrollTop || 0;
      const options = editing ? saveOptions() : {};
      dialog.classList.toggle('share-editing',editing);
      dialog.innerHTML = '<div class="share-shell"><header class="share-heading"><div>' +
        (editing ? button('‹','back','class="share-back" aria-label="返回素材"') : '') +
        '<h2 id="share-dialog-title">' + (editing ? '编辑分享图' : '选择素材') + '</h2></div><div class="share-heading-actions">' +
        button('关闭','close','class="share-close" aria-label="关闭分享图编辑器"') +
        (editing ? button(isMiniTool() ? '保存到相册' : '保存','save','class="primary share-save"' +
          (options.issue ? ' disabled aria-describedby="share-save-restriction"' : '')) : '') +
        '</div></header><div class="share-main">' + (editing ? editView(options) : chooseView()) + '</div>' +
        '<p role="status" aria-live="polite" data-share-status class="share-status"></p>' +
        button('取消取色','cancel-sample','class="share-sample-cancel" hidden') + '</div>';
      if (editing && toolScroll) dialog.querySelector('[data-share-panel]').scrollTop = toolScroll;
      preview = dialog.querySelector('[data-share-preview]');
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
      if (name === 'cover' && media.cover) {
        media.cover = null;
        media.imageFile = null;
      }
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
        control.textContent = control.dataset.playLabel;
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
          control.textContent = control.dataset.playLabel;
          seek(media.video, media.coverTime).then(draw).catch(() => {});
        } else frame = requestAnimationFrame(tick);
      };
      tick();
    }

    function blobOf(image,type='image/png') {
      return new Promise((resolve,reject) => {
        if (image.toBlob) image.toBlob(blob => blob ? resolve(blob) : reject(Error('导出失败，请重试。')),type,.92);
        else {
          const url=image.toDataURL(type,.92);
          const bytes=Uint8Array.from(atob(url.split(',')[1]),character=>character.charCodeAt(0));
          resolve(new Blob([bytes],{type}));
        }
      });
    }

    function saveBrowserFile(file) {
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = file.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    }

    async function exportImage(format) {
      await loadActiveFont();
      const image = canvas();
      const size = painter.outputSize(state);
      image.width = size.width;
      image.height = size.height;
      painter.paint(image,state,mediaEl());
      const mime = 'image/' + format;
      const blob = await blobOf(image,mime);
      if (blob.type !== mime) throw Error('当前设备不支持保存为原图片格式。');
      if (isMiniTool()) {
        const bridge = mediaBridge();
        const data = await readFile(blob,'readAsDataURL');
        let filePath = data;
        if (blob.size > 1024*1024 && bridge.writeTempFile) {
          const local = await bridge.writeTempFile({data});
          if (!local?.filePath) throw Error('未能生成保存文件，请重试。');
          filePath = local.filePath;
        }
        const result = await bridge.saveImageToPhotosAlbum({filePath});
        if (!result?.errMsg?.endsWith(':ok')) throw Error('未能确认保存。请查看相册，或检查小红书的相册权限。');
        message('已保存到相册。');
        return;
      }
      saveBrowserFile(new File([blob],'万事历分享图.' + (format === 'jpeg' ? 'jpg' : format),{type:mime}));
      message('已下载图片，可在浏览器下载记录中查看。');
    }

    async function exportVideo(format) {
      const {video,videoFile,from,to,coverTime} = state.media;
      const surface = canvas();
      const size = painter.outputSize(state,960);
      surface.width = size.width;
      surface.height = size.height;
      let result;
      try {
        await loadActiveFont();
        result = await motion.encode({
          video,sourceFile:videoFile,from,to,surface,seek,openDataVideo,releaseVideo,format,
          bitrate:3000000,paint:(target,frameSource) => painter.paint(target,state,frameSource)
        });
      } finally {
        video.pause();
        try { await seek(video,coverTime); } catch {}
        draw();
      }
      saveBrowserFile(new File([result.blob],'万事历分享视频.' + format,{type:'video/' + format}));
      message('已下载视频，可在浏览器下载记录中查看。');
    }

    async function save() {
      const options = saveOptions();
      if (busy || options.issue) return;
      busy = true;
      stopPlayback();
      const controls = [...dialog.querySelectorAll('button,input')].filter(control => !control.disabled);
      controls.forEach(control => { control.disabled = true; });
      message(options.video ? '正在保存视频，请保持此页面在前台…' : '正在保存图片…');
      try {
        if (options.video) await exportVideo(options.video);
        else await exportImage(options.image);
      } catch (error) {
        message(error.name === 'AbortError' ? '已取消保存。' : error.message || '保存失败，请重试。',error.name !== 'AbortError');
      } finally {
        controls.forEach(control => { control.disabled = false; });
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
      if (['start','end','cover'].includes(name)) {
        clipInput(name,value);
        return;
      } else if (name === 'alpha') state.alpha = value;
      else if (name === 'reference') state.hiddenReferences[Number(input.dataset.index)] = !input.checked;
      else state[name] = input.checked;
      draw();
    });
    async function readCover(file) {
      if (!file || !state?.media?.video) return;
      const media = state.media;
      const token = ++coverRequest;
      const url = URL.createObjectURL(file);
      try {
        if (file.size > 45 * 1024 * 1024) throw Error('请选择小于 45 MB 的封面。');
        const image = new Image();
        await mediaReady(image,'load',() => { image.src = url; });
        if (state?.media !== media || token !== coverRequest) { URL.revokeObjectURL(url); return; }
        if (media.customCoverUrl) {
          URL.revokeObjectURL(media.customCoverUrl);
          media.urls = media.urls.filter(item => item !== media.customCoverUrl);
        }
        media.customCoverUrl = url;
        media.urls.push(url);
        media.cover = image;
        media.imageFile = file;
        draw();
        message('已换成选中的封面。');
      } catch (error) {
        URL.revokeObjectURL(url);
        if (state?.media === media) message(error.message,true);
      }
    }

    dialog.addEventListener('change', event => {
      const input = event.target;
      if (input.matches('[data-share-file], [data-share-live-video]')) {
        const files = Array.from(input.files);
        input.value = '';
        readFiles(files,input.matches('[data-share-live-video]'));
      }
      if (input.matches('[data-share-cover-file]')) {
        const file=event.target.files[0];
        event.target.value='';
        readCover(file);
      }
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
      const sourcePicker = {
        replace:'[data-share-file]',
        'replace-cover':'[data-share-cover-file]',
        'add-live-video':'[data-share-live-video]'
      }[action];
      if (sourcePicker) {
        dialog.querySelector(sourcePicker).click();
        return;
      }
      if (action === 'save') { save(); return; }
      if (action === 'zoom-in' || action === 'zoom-out') {
        toolbarZoom(action === 'zoom-in' ? 1.18 : 1/1.18);
        return;
      }
      if (action === 'free-size') {
        const width=dialog.querySelector('[data-share-width]');
        const height=dialog.querySelector('[data-share-height]');
        if (!width.value || !height.value || !width.validity.valid || !height.validity.valid) {
          message('宽和高都填写 480 到 1920 之间的整数。',true);
          return;
        }
        state.freeSize = [Number(width.value),Number(height.value)];
        state.freeSizeEdited = true;
        draw();
        message('已应用自定义比例。');
        return;
      }
      if (action === 'play') { play().catch(error => { stopPlayback(); message(error.message,true); control.textContent=control.dataset.playLabel; }); return; }
      if (action === 'color') { colorPanel(value,control); return; }
      if (action === 'type' && value === state.type) {
        if (value !== 'solid') dialog.querySelector('[data-share-file]').click();
        return;
      }
      stopPlayback();
      if (action === 'type') { resetMedia(value); selectType(value); return; }
      if (action === 'remove') resetMedia(state.kind === 'image' ? 'image' : 'solid');
      if (action === 'kind') {
        state.kind = value;
        if (state.kind === 'image' && state.type === 'solid') resetMedia('image');
      }
      if (action === 'next') { state.step = 2; state.layer = 'media'; }
      if (action === 'back') { state.step = 1; state.layer = 'media'; }
      if (['style','tab','ratio','layer','font','language'].includes(action)) state[action] = value;
      if (action === 'style' && value !== 'background') state.layer = 'media';
      if (action === 'position') state.panelPosition = {x:state.panelPosition.x,y:{top:0,center:.5,bottom:1}[value]};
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
    function clearSession() {
      ++request;
      ++coverRequest;
      stopPlayback();
      release(state?.media);
      state = null;
      preview = null;
      color = null;
      dialog.textContent = '';
    }

    dialog.addEventListener('close', () => {
      if (!dialog.open && state) clearSession();
    });

    return {
      open(kind, day) {
        if (dialog.open) return;
        if (state) clearSession();
        const data = getData(day);
        if (kind === 'diary' && !data.diary) return;
        state = { ...data, kind, step:1, type:'solid', style:'background', tab:'content', ratio:'portrait', freeSize:[1080,1440], panelPosition:{x:.5,y:1}, layer:'media',
          language:'zh', font:fonts.zh[0][0], background:pickColors[0], panel:'#f7f5ee', alpha:.93,
          circles:true, holidays:true, terms:true, dateVisible:true, lunar:true, hiddenReferences:{},
          crop:{zoom:1,x:.5,y:.5}, media:null };
        render();
        dialog.showModal();
      }
    };
  };
})();
