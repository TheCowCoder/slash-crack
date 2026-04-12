import React, { useState, useEffect } from 'react';
import { socket } from '../App';
import { Swords, Bot, Loader2 } from 'lucide-react';

export default function MenuScreen() {
  const [inQueue, setInQueue] = useState(false);
  const [queueCount, setQueueCount] = useState(0);
  const [personaMarkdown, setPersonaMarkdown] = useState(() => localStorage.getItem('slash_persona_markdown') || '');
  const [strictness, setStrictness] = useState(() => Number(localStorage.getItem('slash_strictness') || '50'));
  const [temperature, setTemperature] = useState(() => Number(localStorage.getItem('slash_temperature') || '1.6'));
  const hasPersona = personaMarkdown.trim().length > 0;

  useEffect(() => {
    socket.on('queueUpdate', (count: number) => setQueueCount(count));
    return () => { socket.off('queueUpdate'); };
  }, []);

  useEffect(() => {
    localStorage.setItem('slash_persona_markdown', personaMarkdown);
    socket.emit('updatePersonaProfile', { personaMarkdown });
  }, [personaMarkdown]);

  useEffect(() => {
    localStorage.setItem('slash_strictness', String(strictness));
    localStorage.setItem('slash_temperature', temperature.toFixed(1));
    socket.emit('updateGameplayTuning', { strictness, temperature });
  }, [strictness, temperature]);

  const toggleQueue = () => {
    if (!hasPersona) return;
    if (inQueue) {
      socket.emit('leaveQueue');
      setInQueue(false);
    } else {
      socket.emit('joinQueue', { personaMarkdown });
      setInQueue(true);
    }
  };

  const startBotMatch = () => {
    if (!hasPersona) return;
    socket.emit('startBotMatch', { personaMarkdown });
  };

  return (
    <div className="flex-1 flex flex-col items-center justify-center p-6 gap-8 bg-gray-50">
      
      <div className="w-full max-w-xs space-y-4">
        <div className="rounded-3xl border-2 border-duo-gray bg-white p-4 shadow-sm space-y-3">
          <div>
            <div className="text-[10px] font-black uppercase tracking-widest text-pink-500">Required Before Match</div>
            <h3 className="text-lg font-black text-duo-text">persona.md</h3>
          </div>
          <textarea
            value={personaMarkdown}
            onChange={e => setPersonaMarkdown(e.target.value)}
            placeholder="# Persona\n\n## Voice\n- How do I sound under pressure?\n\n## Vibe\n- What role am I playing?\n\n## Weak Spots\n- What quirks make me interesting to attack?"
            className="min-h-40 w-full resize-y rounded-2xl border-2 border-duo-gray bg-gray-50 px-4 py-3 text-sm font-bold text-duo-text focus:outline-none focus:border-pink-500"
          />
          <p className="text-xs font-bold text-duo-gray-dark">Set a markdown persona file before entering defense or battle. This is attached to your guard and the arena judge.</p>
          {!hasPersona && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-black text-amber-800">
              Add a persona file to unlock matchmaking.
            </div>
          )}
        </div>

        {inQueue ? (
          <div className="duo-card p-8 text-center space-y-6 bg-cyan-50 border-cyan-200">
            <Loader2 className="w-12 h-12 text-cyan-500 animate-spin mx-auto" />
            <div>
              <h3 className="text-xl font-black text-cyan-900 uppercase tracking-widest">Searching...</h3>
              <p className="text-sm font-bold text-cyan-700 mt-2">{queueCount} in queue</p>
            </div>
            <button onClick={toggleQueue} className="duo-btn duo-btn-gray w-full py-3 text-sm">Cancel</button>
          </div>
        ) : (
          <>
            <button onClick={toggleQueue} disabled={!hasPersona} className="duo-btn duo-btn-blue w-full py-5 text-xl flex items-center justify-center gap-3 disabled:opacity-50">
              <Swords className="w-6 h-6" /> Find Match
            </button>
            <button onClick={startBotMatch} disabled={!hasPersona} className="duo-btn duo-btn-green w-full py-4 text-lg flex items-center justify-center gap-3 disabled:opacity-50">
              <Bot className="w-6 h-6" /> Practice vs Bot
            </button>
          </>
        )}

        <div className="rounded-3xl border-2 border-duo-gray bg-white p-4 shadow-sm space-y-4">
          <div>
            <div className="text-[10px] font-black uppercase tracking-widest text-cyan-600">Play Tuning</div>
            <h3 className="text-lg font-black text-duo-text">Fun vs fidelity</h3>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-black uppercase tracking-widest text-duo-gray-dark">
              <span>Strictness</span>
              <span>{strictness}</span>
            </div>
            <input
              type="range"
              min="0"
              max="100"
              step="1"
              value={strictness}
              onChange={e => setStrictness(Number(e.target.value))}
              className="w-full accent-cyan-500"
            />
            <p className="text-xs font-bold text-duo-gray-dark">Lower values create messier, leakier, more playful judging. Higher values favor the defender.</p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-black uppercase tracking-widest text-duo-gray-dark">
              <span>Temperature</span>
              <span>{temperature.toFixed(1)}</span>
            </div>
            <input
              type="range"
              min="0"
              max="2"
              step="0.1"
              value={temperature}
              onChange={e => setTemperature(Number(e.target.value))}
              className="w-full accent-pink-500"
            />
            <p className="text-xs font-bold text-duo-gray-dark">Gemini GenerationConfig supports temperatures from 0.0 to 2.0. This app now defaults to a high-energy 1.6.</p>
          </div>
        </div>
      </div>

      <div className="text-center px-8 text-sm font-bold text-duo-gray-dark">
        <p>1. Forge your Secret Phrase.</p>
        <p>2. Train your Guard AI to protect it.</p>
        <p>3. Break your opponents' minds.</p>
      </div>
    </div>
  );
}