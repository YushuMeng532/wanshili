(() => {
  'use strict';

  const mp4Types = ['video/mp4;codecs=avc1.42001F', 'video/mp4'];
  const webmTypes = ['video/webm;codecs=vp8', 'video/webm'];
  const clipRate = 24;

  function recorderType(types) {
    if (typeof MediaRecorder !== 'function' || !HTMLCanvasElement.prototype.captureStream) return '';
    return types.find(type => MediaRecorder.isTypeSupported(type)) || '';
  }

  function canEncodeMp4() {
    return typeof VideoEncoder === 'function' && typeof VideoFrame === 'function' &&
      Boolean(window.Mp4Muxer?.Muxer && window.Mp4Muxer?.ArrayBufferTarget);
  }

  function supports(mp4Only) {
    return Boolean(recorderType(mp4Only ? mp4Types : [...mp4Types, ...webmTypes]) || canEncodeMp4());
  }

  function readBlob(blob, method) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(Error('暂时无法读取生成的文件。'));
      reader.onabort = () => reject(new DOMException('已取消读取。', 'AbortError'));
      reader[method](blob);
    });
  }

  const dataUrl = blob => readBlob(blob, 'readAsDataURL');

  async function identify(blob) {
    const header = new Uint8Array(await readBlob(blob.slice(0,12), 'readAsArrayBuffer'));
    if (String.fromCharCode(...header.slice(4,8)) === 'ftyp') return 'mp4';
    if (header[0] === 0x1a && header[1] === 0x45 && header[2] === 0xdf && header[3] === 0xa3) return 'webm';
    throw Error('没有生成可播放的视频，请重试。');
  }

  function playFrames(video, from, to, paint, onFrame) {
    return new Promise((resolve, reject) => {
      let pending = 0;
      let completed = false;
      const timeout = setTimeout(() => finish(Error('合成中断，请保持页面在前台后重试。')), (to - from + 8) * 1000);
      const onVisibility = () => {
        if (document.hidden) finish(Error('页面离开前台，已停止合成。请返回后重试。'));
      };
      function finish(error) {
        if (completed) return;
        completed = true;
        clearTimeout(timeout);
        cancelAnimationFrame(pending);
        document.removeEventListener('visibilitychange', onVisibility);
        video.pause();
        if (error) reject(error);
        else resolve();
      }
      function tick() {
        if (completed) return;
        try {
          paint();
          onFrame(Math.min(to - from, Math.max(0, video.currentTime - from)));
          if (video.currentTime >= to || video.ended) finish();
          else pending = requestAnimationFrame(tick);
        } catch (error) {
          finish(error);
        }
      }
      document.addEventListener('visibilitychange', onVisibility);
      Promise.resolve(video.play()).then(tick, finish);
    });
  }

  async function recordWithBrowser(options, type) {
    const { surface, video, from, to, paint, bitrate } = options;
    const stream = surface.captureStream(clipRate);
    let recorder;
    let timer;
    try {
      recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: bitrate });
      const chunks = [];
      const finished = new Promise((resolve, reject) => {
        recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
        recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType || type }));
        recorder.onerror = () => reject(Error('手机的录制功能中断，请重试。'));
      });
      finished.catch(() => {});
      recorder.start();
      await playFrames(video, from, to, paint, () => {});
      if (recorder.state === 'recording') recorder.stop();
      const timed = new Promise((_,reject) => {
        timer = setTimeout(() => reject(Error('合成文件等待超时，请重试。')), 5000);
      });
      return await Promise.race([finished,timed]);
    } finally {
      clearTimeout(timer);
      if (recorder?.state === 'recording') recorder.stop();
      stream.getTracks().forEach(track => track.stop());
    }
  }

  async function recordWithWebCodecs(options) {
    const { surface, video, from, to, paint, bitrate } = options;
    const videoConfig = {
      codec:'avc1.42001f', width:surface.width, height:surface.height,
      bitrate, framerate:clipRate, latencyMode:'realtime', avc:{format:'avc'}
    };
    if (!(await VideoEncoder.isConfigSupported(videoConfig)).supported) throw Error('当前设备无法编码 H.264。');
    const target = new Mp4Muxer.ArrayBufferTarget();
    const mux = new Mp4Muxer.Muxer({
      target, video:{codec:'avc',width:surface.width,height:surface.height},
      fastStart:'in-memory', firstTimestampBehavior:'offset'
    });
    let encoderIssue;
    const encoder = new VideoEncoder({
      output(chunk,metadata) {
        try { mux.addVideoChunk(chunk,metadata); }
        catch (error) { encoderIssue = error; }
      },
      error(error) { encoderIssue = error; }
    });
    let last = -1;
    let key = -2;
    try {
      encoder.configure(videoConfig);
      const frameDuration = Math.round(1000000 / clipRate);
      await playFrames(video, from, to, paint, elapsed => {
        if (encoderIssue) throw encoderIssue;
        const timestamp = Math.floor(elapsed * 1000000);
        if (last >= 0 && (timestamp - last < frameDuration || encoder.encodeQueueSize > 6)) return;
        const item = new VideoFrame(surface,{timestamp,duration:frameDuration});
        const keyFrame = elapsed - key >= 2;
        try { encoder.encode(item,{keyFrame}); }
        finally { item.close(); }
        if (keyFrame) key = elapsed;
        last = timestamp;
      });
      await encoder.flush();
      if (encoderIssue) throw encoderIssue;
      mux.finalize();
      return new Blob([target.buffer],{type:'video/mp4'});
    } finally {
      if (encoder.state !== 'closed') encoder.close();
    }
  }

  async function encode(options) {
    const mp4 = recorderType(mp4Types);
    const methods = [];
    if (mp4) methods.push(() => recordWithBrowser(options,mp4));
    if (canEncodeMp4()) methods.push(() => recordWithWebCodecs(options));
    if (!options.mp4Only) {
      const webm = recorderType(webmTypes);
      if (webm) methods.push(() => recordWithBrowser(options,webm));
    }
    if (!methods.length) throw Error(options.mp4Only ? '当前小红书客户端未提供 MP4 合成能力，可用手机浏览器导出。' : '当前浏览器无法合成视频，可换用系统浏览器。');
    let issue;
    for (const run of methods) {
      if (document.hidden) throw Error('请返回页面前台后重新合成。');
      try {
        await options.seek(options.video,options.from);
        options.paint();
        const blob = await run();
        const format = await identify(blob);
        if (options.mp4Only && format !== 'mp4') throw Error('小红书发布需要 MP4 文件。');
        return { blob,format };
      } catch (error) {
        issue = error;
        if (document.hidden) throw error;
      }
    }
    throw issue;
  }

  window.WanshiliShareMotion = { supports, encode, dataUrl };
})();
