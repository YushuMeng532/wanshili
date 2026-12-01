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

  function supports(format) {
    return format === 'webm' ? Boolean(recorderType(webmTypes)) : Boolean(recorderType(mp4Types) || canEncodeMp4());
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

  function isSourceSecurityError(error) {
    return error?.name === 'SecurityError' || /tainted|origin.clean/i.test(error?.message || '');
  }

  function assertReadable(surface) {
    surface.getContext('2d').getImageData(0,0,1,1);
  }

  function frameFactory(surface) {
    let usePixels = false;
    return init => {
      if (!usePixels) {
        try { return new VideoFrame(surface,init); }
        catch (error) {
          if (!isSourceSecurityError(error)) throw error;
          usePixels = true;
        }
      }
      const {width,height} = surface;
      // Reading the bitmap still requires an origin-clean canvas.
      const {data} = surface.getContext('2d').getImageData(0,0,width,height);
      return new VideoFrame(data,{...init,format:'RGBA',codedWidth:width,codedHeight:height});
    };
  }

  async function createMp4Encoder(surface,bitrate) {
    const config = {
      codec:'avc1.42001f',width:surface.width,height:surface.height,
      bitrate,framerate:clipRate,latencyMode:'realtime',avc:{format:'avc'}
    };
    if (!(await VideoEncoder.isConfigSupported(config)).supported) throw Error('当前设备无法编码 H.264。');
    const target = new Mp4Muxer.ArrayBufferTarget();
    const muxer = new Mp4Muxer.Muxer({
      target,video:{codec:'avc',width:surface.width,height:surface.height},
      fastStart:'in-memory',firstTimestampBehavior:'offset'
    });
    let issue;
    const encoder = new VideoEncoder({
      output(chunk,metadata) {
        try { muxer.addVideoChunk(chunk,metadata); }
        catch (error) { issue = error; }
      },
      error(error) { issue = error; }
    });
    try { encoder.configure(config); }
    catch (error) { if (encoder.state !== 'closed') encoder.close(); throw error; }
    const frame = frameFactory(surface);
    let lastKey = -2000000;
    return {
      get queueSize() { return encoder.encodeQueueSize; },
      add(timestamp,duration) {
        if (issue) throw issue;
        const item = frame({timestamp,duration});
        const keyFrame = timestamp-lastKey >= 2000000;
        try { encoder.encode(item,{keyFrame}); }
        finally { item.close(); }
        if (keyFrame) lastKey = timestamp;
      },
      async flush() {
        await encoder.flush();
        if (issue) throw issue;
      },
      async finish() {
        await this.flush();
        muxer.finalize();
        return new Blob([target.buffer],{type:'video/mp4'});
      },
      close() { if (encoder.state !== 'closed') encoder.close(); }
    };
  }

  async function recordWithWebCodecs(options) {
    const {surface,video,from,to,paint,bitrate} = options;
    const encoder = await createMp4Encoder(surface,bitrate);
    let last = -1;
    const frameDuration = Math.round(1000000/clipRate);
    try {
      await playFrames(video,from,to,paint,elapsed => {
        const timestamp = Math.floor(elapsed*1000000);
        if (last >= 0 && (timestamp-last < frameDuration || encoder.queueSize > 6)) return;
        encoder.add(timestamp,frameDuration);
        last = timestamp;
      });
      return await encoder.finish();
    } finally { encoder.close(); }
  }

  let decoderModule;
  function loadLocalDecoder() {
    if (window.WanshiliLocalVideo) return Promise.resolve(window.WanshiliLocalVideo);
    if (!decoderModule) {
      decoderModule = new Promise((resolve,reject) => {
        const script = document.createElement('script');
        script.src = './assets/share-local-video.js';
        script.onload = () => window.WanshiliLocalVideo ?
          resolve(window.WanshiliLocalVideo) : reject(Error('本地视频解码器暂时不可用。'));
        script.onerror = () => { script.remove(); reject(Error('本地视频解码器暂时不可用。')); };
        document.head.append(script);
      });
      decoderModule.catch(() => { decoderModule = null; });
    }
    return decoderModule;
  }

  async function recordFromLocalFile(options) {
    const {surface,sourceFile,from,to,paint,bitrate} = options;
    const module = await loadLocalDecoder();
    const {Input,BlobSource,VideoSampleSink,MP4,QTFF,WEBM} = module;
    const input = new Input({formats:[MP4,QTFF,WEBM].filter(Boolean),source:new BlobSource(sourceFile)});
    const sampleCanvas = document.createElement('canvas');
    let encoder;
    try {
      const track = await input.getPrimaryVideoTrack();
      if (!track || !await track.canDecode()) throw Error('当前设备无法解码这段视频。');
      const timing = new VideoSampleSink(track);
      const start = Math.max(from,await track.getFirstTimestamp());
      const duration = to-start;
      if (duration <= 0) throw Error('未读取到所选的片段。');
      encoder = await createMp4Encoder(surface,bitrate);
      function drawSample(sample,target) {
        const scale = Math.min(1,1440/Math.max(sample.displayWidth,sample.displayHeight));
        const width = Math.max(1,Math.round(sample.displayWidth*scale));
        const height = Math.max(1,Math.round(sample.displayHeight*scale));
        if (sampleCanvas.width !== width || sampleCanvas.height !== height) {
          sampleCanvas.width = width;
          sampleCanvas.height = height;
        }
        sample.draw(sampleCanvas.getContext('2d'),0,0,width,height);
        paint(target,sampleCanvas);
      }
      const count = Math.ceil(duration*clipRate);
      const timestamps = Array.from({length:count},(_,index) => start+index/clipRate);
      let index = 0, written = 0;
      for await (const sample of timing.samplesAtTimestamps(timestamps)) {
        const elapsed = index++/clipRate;
        if (!sample) continue;
        try {
          if (document.hidden) throw Error('请返回页面前台后重新合成。');
          drawSample(sample,surface);
          const timestamp = Math.round(elapsed*1000000);
          const frameDuration = Math.max(1,Math.round(Math.min(1/clipRate,duration-elapsed)*1000000));
          encoder.add(timestamp,frameDuration);
          written++;
        } finally { sample.close(); }
        if (encoder.queueSize > 6) await encoder.flush();
      }
      if (!written) throw Error('未读取到所选的片段。');
      return {blob:await encoder.finish()};
    } finally {
      encoder?.close();
      input.dispose();
    }
  }

  async function recordFromElement(options) {
    const {format} = options;
    const type = recorderType(format === 'webm' ? webmTypes : mp4Types);
    const members = [];
    if (type) members.push(config => recordWithBrowser(config,type));
    if (format === 'mp4' && canEncodeMp4()) members.push(recordWithWebCodecs);
    if (!members.length) throw Error('当前浏览器无法按原格式保存这段视频。');
    const {surface,video,from,seek,paint} = options;
    const config = {...options,paint:() => paint(surface,video)};
    let issue;
    for (const run of members) {
      if (document.hidden) throw Error('请返回页面前台后重新合成。');
      try {
        await seek(video,from);
        config.paint();
        assertReadable(surface);
        const blob = await run(config);
        if (await identify(blob) !== format) throw Error('当前浏览器无法按原格式保存这段视频。');
        return {blob};
      } catch (error) {
        issue = error;
        if (document.hidden || isSourceSecurityError(error)) throw error;
      }
    }
    throw issue;
  }

  async function encode(options) {
    try { return await recordFromElement(options); }
    catch (error) { if (!isSourceSecurityError(error)) throw error; }
    const {surface,sourceFile} = options;
    if (sourceFile && options.format === 'mp4' && canEncodeMp4() && typeof VideoDecoder === 'function') {
      try {
        surface.width = surface.width;
        return await recordFromLocalFile(options);
      } catch (error) { if (document.hidden) throw error; }
    }
    if (sourceFile && options.openDataVideo) {
      let duplicate;
      try {
        duplicate = await options.openDataVideo(sourceFile);
        surface.width = surface.width;
        return await recordFromElement({...options,video:duplicate});
      } catch (error) {
        if (document.hidden) throw error;
      } finally {
        if (duplicate) options.releaseVideo(duplicate);
      }
    }
    throw Error('当前浏览器无法读取这段视频。请从相册重新选择原文件再试。');
  }

  window.WanshiliShareMotion = { supports, encode };
})();
