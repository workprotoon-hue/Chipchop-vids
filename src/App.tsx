/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect } from 'react';
import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile, toBlobURL } from '@ffmpeg/util';
import { Video, Play, Download, Loader2, CheckCircle2, AlertCircle, Scissors, FileArchive, Pause, Volume2, VolumeX, Maximize, SkipBack, SkipForward, Eye } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import JSZip from 'jszip';

interface Clip {
  id: number;
  url?: string;
  name: string;
  start: number;
  end: number;
  progress: number;
  isDone: boolean;
}

export default function App() {
  const [loaded, setLoaded] = useState(false);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState('');
  const [clips, setClips] = useState<Clip[]>([]);
  const currentSegmentIndexRef = useRef<number>(-1);
  const [zipping, setZipping] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [currentVideoUrl, setCurrentVideoUrl] = useState<string | null>(null);
  const ffmpegRef = useRef(new FFmpeg());
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    loadFFmpeg();
  }, []);

  const loadFFmpeg = async () => {
    const baseURL = 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm';
    const ffmpeg = ffmpegRef.current;
    
    ffmpeg.on('log', ({ message }) => {
      console.log(message);
    });

    ffmpeg.on('progress', ({ progress: p }) => {
      if (currentSegmentIndexRef.current !== -1) {
        setClips(prev => prev.map((clip, idx) => 
          idx === currentSegmentIndexRef.current 
            ? { ...clip, progress: Math.round(p * 100) } 
            : clip
        ));
      }
    });

    try {
      await ffmpeg.load({
        coreURL: await toBlobURL(`${baseURL}/ffmpeg-core.js`, 'text/javascript'),
        wasmURL: await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, 'application/wasm'),
      });
      setLoaded(true);
    } catch (error) {
      console.error('Failed to load FFmpeg:', error);
      setStatus('Error loading FFmpeg. Ensure COOP/COEP headers are set.');
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setVideoFile(file);
      setClips([]);
      setProgress(0);
      setStatus('');
    }
  };

  useEffect(() => {
    if (videoFile) {
      const url = URL.createObjectURL(videoFile);
      setCurrentVideoUrl(url);
      return () => URL.revokeObjectURL(url);
    }
  }, [videoFile]);

  const togglePlay = () => {
    if (videoRef.current) {
      if (isPlaying) {
        videoRef.current.pause();
      } else {
        videoRef.current.play();
      }
      setIsPlaying(!isPlaying);
    }
  };

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseFloat(e.target.value);
    setVolume(val);
    if (videoRef.current) {
      videoRef.current.volume = val;
      setIsMuted(val === 0);
    }
  };

  const toggleMute = () => {
    if (videoRef.current) {
      const newMute = !isMuted;
      setIsMuted(newMute);
      videoRef.current.muted = newMute;
    }
  };

  const handleTimeUpdate = () => {
    if (videoRef.current) {
      setCurrentTime(videoRef.current.currentTime);
    }
  };

  const handleLoadedMetadata = () => {
    if (videoRef.current) {
      setDuration(videoRef.current.duration);
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseFloat(e.target.value);
    if (videoRef.current) {
      videoRef.current.currentTime = val;
      setCurrentTime(val);
    }
  };

  const toggleFullscreen = () => {
    if (videoRef.current) {
      if (document.fullscreenElement) {
        document.exitFullscreen();
      } else {
        videoRef.current.parentElement?.requestFullscreen();
      }
    }
  };

  const skip = (amount: number) => {
    if (videoRef.current) {
      videoRef.current.currentTime += amount;
    }
  };

  const previewClip = (url: string) => {
    setCurrentVideoUrl(url);
    if (videoRef.current) {
      videoRef.current.load();
      videoRef.current.play();
      setIsPlaying(true);
    }
    // Scroll to player
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const formatTime = (time: number) => {
    const hrs = Math.floor(time / 3600);
    const mins = Math.floor((time % 3600) / 60);
    const secs = Math.floor(time % 60);
    const ms = Math.floor((time % 1) * 1000);
    
    const parts = [];
    if (hrs > 0) parts.push(hrs.toString().padStart(2, '0'));
    parts.push(mins.toString().padStart(2, '0'));
    parts.push(secs.toString().padStart(2, '0'));
    
    return `${parts.join(':')}.${ms.toString().padStart(3, '0')}`;
  };

  const splitVideo = async () => {
    if (!videoFile || !loaded) return;

    setProcessing(true);
    setClips([]);
    setProgress(0);
    const ffmpeg = ffmpegRef.current;

    try {
      // Write the file to FFmpeg's virtual file system
      setStatus('Reading video file...');
      await ffmpeg.writeFile('input.mp4', await fetchFile(videoFile));

      // Get video duration
      // We can use a temporary video element to get duration if needed, 
      // but let's try to get it from ffmpeg if possible or just use the video element ref
      const duration = videoRef.current?.duration || 0;
      if (duration === 0) {
        setStatus('Could not determine video duration.');
        setProcessing(false);
        return;
      }

      const segmentDuration = 3.0;
      const totalSegments = Math.ceil(duration / segmentDuration);
      
      // Initialize clips list with placeholders
      const initialClips: Clip[] = [];
      for (let i = 0; i < totalSegments; i++) {
        const start = i * segmentDuration;
        const end = Math.min((i + 1) * segmentDuration, duration);
        initialClips.push({
          id: i,
          name: `Clip ${i + 1}`,
          start,
          end,
          progress: 0,
          isDone: false
        });
      }
      setClips(initialClips);

      for (let i = 0; i < totalSegments; i++) {
        currentSegmentIndexRef.current = i;
        const start = i * segmentDuration;
        const end = Math.min((i + 1) * segmentDuration, duration);
        const outputName = `clip_${i}.mp4`;

        setStatus(`Processing Clip ${i + 1} of ${totalSegments} (${start.toFixed(1)}s - ${end.toFixed(1)}s)...`);

        await ffmpeg.exec([
          '-ss', start.toString(),
          '-t', segmentDuration.toString(),
          '-i', 'input.mp4',
          '-async', '1',
          '-r', '30',
          '-vcodec', 'libx264',
          '-acodec', 'aac',
          '-preset', 'ultrafast',
          '-strict', '-2',
          '-avoid_negative_ts', 'make_zero',
          outputName
        ]);

        const data = await ffmpeg.readFile(outputName);
        const url = URL.createObjectURL(new Blob([(data as any).buffer], { type: 'video/mp4' }));
        
        setClips(prev => prev.map((clip, idx) => 
          idx === i 
            ? { ...clip, url, isDone: true, progress: 100 } 
            : clip
        ));

        setProgress(Math.round(((i + 1) / totalSegments) * 100));
      }

      currentSegmentIndexRef.current = -1;
      setStatus('Splitting complete!');
    } catch (error) {
      console.error('Splitting error:', error);
      setStatus('An error occurred during splitting.');
    } finally {
      setProcessing(false);
    }
  };

  const downloadAllAsZip = async () => {
    const finishedClips = clips.filter(c => c.isDone && c.url);
    if (finishedClips.length === 0) return;
    
    setZipping(true);
    setStatus('Creating ZIP archive...');
    const zip = new JSZip();

    try {
      for (const clip of finishedClips) {
        if (!clip.url) continue;
        const response = await fetch(clip.url);
        const blob = await response.blob();
        const fileName = `clip_${clip.id + 1}.mp4`;
        zip.file(fileName, blob);
      }

      const content = await zip.generateAsync({ type: 'blob' });
      const zipUrl = URL.createObjectURL(content);
      
      const link = document.createElement('a');
      link.href = zipUrl;
      link.download = `precise_splits_${new Date().getTime()}.zip`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      
      setStatus('ZIP downloaded successfully!');
    } catch (error) {
      console.error('Error creating ZIP:', error);
      setStatus('Failed to create ZIP archive.');
    } finally {
      setZipping(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0a0a0a] text-gray-100 font-sans p-4 md:p-8 flex flex-col items-center">
      <header className="w-full max-w-2xl mb-8 text-center">
        <motion.div 
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-center justify-center gap-3 mb-2"
        >
          <div className="p-3 bg-orange-600 rounded-2xl shadow-lg shadow-orange-900/20">
            <Scissors className="w-8 h-8 text-white" />
          </div>
          <h1 className="text-3xl font-bold tracking-tight text-white">Precise Split</h1>
        </motion.div>
        <p className="text-gray-400 text-sm">100% accurate 3s video segments with re-encoding</p>
      </header>

      <main className="w-full max-w-2xl space-y-6">
        {/* Upload Section */}
        <section className="bg-[#141414] border border-gray-800 rounded-3xl p-6 shadow-xl">
          <div className="flex flex-col items-center gap-6">
            <div className="w-full aspect-video bg-black rounded-2xl overflow-hidden border border-gray-800 flex items-center justify-center relative group">
              {currentVideoUrl ? (
                <div className="w-full h-full relative group/player">
                  <video 
                    ref={videoRef}
                    src={currentVideoUrl} 
                    className="w-full h-full object-contain"
                    onTimeUpdate={handleTimeUpdate}
                    onLoadedMetadata={handleLoadedMetadata}
                    onPlay={() => setIsPlaying(true)}
                    onPause={() => setIsPlaying(false)}
                  />
                  
                  {/* Custom Controls Overlay */}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent opacity-0 group-hover/player:opacity-100 transition-opacity flex flex-col justify-end p-4">
                    {/* Progress Bar */}
                    <div className="flex items-center gap-3 mb-3">
                      <span className="text-[10px] font-mono text-gray-400 w-16">{formatTime(currentTime)}</span>
                      <input 
                        type="range" 
                        min="0" 
                        max={duration || 0} 
                        step="0.001"
                        value={currentTime}
                        onChange={handleSeek}
                        className="flex-1 h-1 bg-gray-700 rounded-full appearance-none cursor-pointer accent-orange-600"
                      />
                      <span className="text-[10px] font-mono text-gray-400 w-16 text-right">{formatTime(duration)}</span>
                    </div>

                    {/* Control Buttons */}
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-4">
                        <button onClick={togglePlay} className="text-white hover:text-orange-500 transition-colors">
                          {isPlaying ? <Pause className="w-6 h-6 fill-current" /> : <Play className="w-6 h-6 fill-current" />}
                        </button>
                        <div className="flex items-center gap-2 group/volume">
                          <button onClick={toggleMute} className="text-white hover:text-orange-500 transition-colors">
                            {isMuted || volume === 0 ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
                          </button>
                          <input 
                            type="range" 
                            min="0" 
                            max="1" 
                            step="0.1"
                            value={isMuted ? 0 : volume}
                            onChange={handleVolumeChange}
                            className="w-0 group-hover/volume:w-20 transition-all h-1 bg-gray-700 rounded-full appearance-none cursor-pointer accent-orange-600"
                          />
                        </div>
                        <div className="flex items-center gap-2">
                          <button onClick={() => skip(-1)} className="text-gray-400 hover:text-white transition-colors">
                            <SkipBack className="w-4 h-4" />
                          </button>
                          <button onClick={() => skip(1)} className="text-gray-400 hover:text-white transition-colors">
                            <SkipForward className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      <button onClick={toggleFullscreen} className="text-white hover:text-orange-500 transition-colors">
                        <Maximize className="w-5 h-5" />
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center text-gray-500">
                  <Video className="w-12 h-12 mb-3 opacity-20" />
                  <p className="text-sm">No video selected</p>
                </div>
              )}
            </div>

            <div className="flex flex-col sm:flex-row gap-3 w-full">
              <label className="flex-1">
                <input 
                  type="file" 
                  accept="video/*" 
                  onChange={handleFileChange} 
                  className="hidden" 
                  disabled={processing}
                />
                <div className={`flex items-center justify-center gap-2 px-6 py-4 rounded-2xl font-semibold transition-all cursor-pointer ${processing ? 'bg-gray-800 text-gray-500 cursor-not-allowed' : 'bg-gray-800 hover:bg-gray-700 text-white'}`}>
                  <Play className="w-5 h-5" />
                  Select Video
                </div>
              </label>

              <button
                onClick={splitVideo}
                disabled={!videoFile || !loaded || processing}
                className={`flex-1 flex items-center justify-center gap-2 px-6 py-4 rounded-2xl font-bold transition-all ${!videoFile || !loaded || processing ? 'bg-orange-900/20 text-orange-900 cursor-not-allowed' : 'bg-orange-600 hover:bg-orange-500 text-white shadow-lg shadow-orange-900/40 active:scale-95'}`}
              >
                {processing ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <Scissors className="w-5 h-5" />
                )}
                Start Precise Split
              </button>
            </div>
          </div>
        </section>

        {/* Progress Section */}
        <AnimatePresence>
          {(processing || progress > 0) && (
            <motion.section 
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="bg-[#141414] border border-gray-800 rounded-3xl p-6 overflow-hidden"
            >
              <div className="flex justify-between items-center mb-4">
                <span className="text-sm font-medium text-gray-400 flex items-center gap-2">
                  {processing ? <Loader2 className="w-4 h-4 animate-spin text-orange-500" /> : <CheckCircle2 className="w-4 h-4 text-green-500" />}
                  {status}
                </span>
                <span className="text-sm font-bold text-white">{progress}%</span>
              </div>
              <div className="w-full h-3 bg-gray-900 rounded-full overflow-hidden">
                <motion.div 
                  className="h-full bg-orange-600"
                  initial={{ width: 0 }}
                  animate={{ width: `${progress}%` }}
                  transition={{ duration: 0.3 }}
                />
              </div>
            </motion.section>
          )}
        </AnimatePresence>

        {/* Clips List */}
        <section className="space-y-3">
          <div className="flex items-center justify-between px-2">
            <h2 className="text-lg font-semibold flex items-center gap-2">
              Generated Clips
              {clips.length > 0 && <span className="text-xs bg-gray-800 px-2 py-1 rounded-full text-gray-400 font-normal">{clips.length} total</span>}
            </h2>
            
            {clips.some(c => c.isDone) && (
              <button
                onClick={downloadAllAsZip}
                disabled={zipping || processing}
                className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition-all ${zipping || processing ? 'bg-gray-800 text-gray-500 cursor-not-allowed' : 'bg-orange-600/10 hover:bg-orange-600/20 text-orange-500 border border-orange-600/20'}`}
              >
                {zipping ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <FileArchive className="w-4 h-4" />
                )}
                Download All (.zip)
              </button>
            )}
          </div>
          <div className="grid gap-3">
            {clips.length === 0 && !processing && (
              <div className="p-8 text-center border border-dashed border-gray-800 rounded-3xl text-gray-600">
                Processed clips will appear here
              </div>
            )}
            {clips.map((clip) => (
              <motion.div 
                key={clip.id}
                initial={{ opacity: 0, x: -20 }}
                animate={{ opacity: 1, x: 0 }}
                className="bg-[#141414] border border-gray-800 p-4 rounded-2xl flex flex-col gap-4 group hover:border-gray-700 transition-colors relative overflow-hidden"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-4">
                    <div className={`w-12 h-12 bg-gray-900 rounded-xl flex items-center justify-center ${clip.isDone ? 'text-orange-500' : 'text-gray-600'}`}>
                      {clip.isDone ? <Video className="w-6 h-6" /> : <Loader2 className="w-6 h-6 animate-spin" />}
                    </div>
                    <div>
                      <p className="font-medium text-white flex items-center gap-2">
                        {clip.name}
                        <span className="text-[10px] font-mono text-orange-500 bg-orange-500/10 px-1.5 py-0.5 rounded border border-orange-500/20">
                          {formatTime(clip.end - clip.start)}
                        </span>
                      </p>
                      <p className="text-xs text-gray-500 flex items-center gap-2">
                        {clip.isDone ? 'MP4 • 30fps' : `Re-encoding... ${clip.progress}%`}
                        <span className="text-[10px] font-mono text-gray-600 border-l border-gray-800 pl-2">
                          {formatTime(clip.start)} — {formatTime(clip.end)}
                        </span>
                      </p>
                    </div>
                  </div>
                  
                  {clip.isDone && clip.url && (
                    <div className="flex items-center gap-2">
                      <button 
                        onClick={() => previewClip(clip.url!)}
                        className="p-3 bg-gray-800 hover:bg-gray-700 text-gray-400 hover:text-white rounded-xl transition-all active:scale-90"
                        title="Preview Clip"
                      >
                        <Eye className="w-5 h-5" />
                      </button>
                      <a 
                        href={clip.url} 
                        download={`clip_${clip.id + 1}.mp4`}
                        className="p-3 bg-gray-800 hover:bg-orange-600 text-gray-400 hover:text-white rounded-xl transition-all active:scale-90"
                        title="Download Clip"
                      >
                        <Download className="w-5 h-5" />
                      </a>
                    </div>
                  )}
                </div>

                {/* Individual Progress Bar */}
                {!clip.isDone && (
                  <div className="w-full h-1 bg-gray-900 rounded-full overflow-hidden">
                    <motion.div 
                      className="h-full bg-orange-600"
                      initial={{ width: 0 }}
                      animate={{ width: `${clip.progress}%` }}
                      transition={{ duration: 0.1 }}
                    />
                  </div>
                )}
              </motion.div>
            ))}
          </div>
        </section>
      </main>

      <footer className="mt-12 text-center text-gray-600 text-xs max-w-md">
        <p className="mb-2">Powered by ffmpeg.wasm v0.12</p>
        <p>
          Note: This app requires a browser that supports SharedArrayBuffer. 
          The server must provide COOP and COEP headers.
        </p>
      </footer>

      {!loaded && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-6">
          <div className="bg-[#141414] border border-gray-800 p-8 rounded-3xl max-w-sm w-full text-center shadow-2xl">
            <Loader2 className="w-12 h-12 animate-spin text-orange-600 mx-auto mb-4" />
            <h3 className="text-xl font-bold mb-2">Initializing FFmpeg</h3>
            <p className="text-gray-400 text-sm">Please wait while we load the video processing engine...</p>
          </div>
        </div>
      )}
    </div>
  );
}
