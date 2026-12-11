import createFFmpegCore from '../vendor/live/ffmpeg-core.js';
import {inspectLiveContainer} from './live-container.js';

const maxOutput = 8 * 1024 * 1024;
async function loadCore() {
  const url = new URL('../vendor/live/ffmpeg-core.wasm.gz',import.meta.url);
  const response = await fetch(url);
  if (!response.ok) throw Error('实况转码工具下载失败，请重试。');
  let binary = await response.arrayBuffer();
  // A server may serve a .gz file verbatim or have already decompressed it.
  if (new DataView(binary).getUint16(0) === 0x1f8b) {
    const stream = new Blob([binary]).stream().pipeThrough(new DecompressionStream('gzip'));
    binary = await new Response(stream).arrayBuffer();
  }
  return createFFmpegCore({wasmBinary:new Uint8Array(binary)});
}

self.onmessage = async ({data}) => {
  try {
    const core = await loadCore();
    core.FS.writeFile('source.mov', new Uint8Array(data.buffer));
    const common = ['-hide_banner','-loglevel','error','-i','source.mov','-map','0:v:0','-map','0:a:0?',
      '-map_metadata','-1','-map_chapters','-1','-sn','-dn'];
    const end = ['-movflags','+faststart','output.mp4'];
    function attempt(args) {
      core.reset();
      if (core.exec(...common,...args,...end) !== 0) return null;
      const size = core.FS.stat('output.mp4').size;
      if (!size || size > maxOutput) return null;
      const bytes = core.FS.readFile('output.mp4');
      const info = inspectLiveContainer(bytes);
      return info?.kind === 'mp4' && info.portableAvc && (!info.audioCodec || info.audioCodec === 'mp4a') ? bytes : null;
    }
    let bytes = data.canRemux ? attempt(['-c','copy','-tag:v','avc1']) : null;
    if (!bytes) {
      // Live Photos can have portrait display transforms and 10-bit HEVC.
      // FFmpeg applies the display rotation before scaling to 8-bit AVC.
      const scale = "scale=w='min(1280,iw)':h='min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1";
      bytes = attempt(['-vf',scale,'-c:v','libx264','-threads','1','-preset','ultrafast','-crf','23',
        '-maxrate','4200k','-bufsize','4200k','-pix_fmt','yuv420p','-r','30','-t','8',
        // Reserve room at the 8s limit for AAC's final encoded packet.
        '-af','atrim=duration=7.94','-c:a','aac','-b:a','128k','-ac','2']);
    }
    if (!bytes) throw Error('无法生成实况播放视频，请确认选择了这张照片的原始短片。');
    self.postMessage({bytes:bytes.buffer},[bytes.buffer]);
  } catch (error) {
    self.postMessage({error:error?.message || '生成实况播放视频失败。'});
  }
};
