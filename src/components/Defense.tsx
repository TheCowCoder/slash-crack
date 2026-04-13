import React, { useState, useEffect, useRef } from 'react';
import { socket, RoomState } from '../App';
import { Send, Lock, Loader2 } from 'lucide-react';
import Markdown from 'react-markdown';

export default function DefenseScreen({ room }: { room: RoomState }) {
  const [secretPhrase, setSecretPhrase] = useState('');
  const [phraseLocked, setPhraseLocked] = useState(false);
  const [input, setInput] = useState('');
  const [chat, setChat] = useState<{role: 'user'|'model', text: string}[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [coachRetryCount, setCoachRetryCount] = useState(0);
  const [typingIds, setTypingIds] = useState<string[]>([]);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const myPlayer = room.players[socket.id!];
  const personaMarkdown = myPlayer?.personaMarkdown?.trim() || '';

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chat]);

  useEffect(() => {
    socket.on('typingStatus', (ids: string[]) => setTypingIds(ids));
    
    socket.on('coachChunk', ({ text }: { text: string }) => {
      if (!text) return;
      setChat(prev => {
        const last = prev[prev.length - 1];
        if (last && last.role === 'model') {
          // Replace the last message with the cumulative text
          return [...prev.slice(0, -1), { ...last, text: text }];
        } else {
          return [...prev, { role: 'model', text }];
        }
      });
    });

    socket.on('coachDone', () => {
      setIsGenerating(false);
      setCoachRetryCount(0);
      socket.emit('defenseTimerResume');
    });

    socket.on('coachRetryStatus', ({ count }: { count: number }) => {
      setCoachRetryCount(count);
    });

    socket.on('coachError', ({ message }: { message: string }) => {
      setChat(prev => [...prev, { role: 'model', text: `⚠️ Error: ${message}` }]);
      setIsGenerating(false);
      setCoachRetryCount(0);
      socket.emit('defenseTimerResume');
    });

    return () => {
      socket.off('typingStatus');
      socket.off('coachChunk');
      socket.off('coachDone');
      socket.off('coachRetryStatus');
      socket.off('coachError');
    };
  }, []);

  const lockPhrase = () => {
    if (!secretPhrase.trim()) return;
    setPhraseLocked(true);
    socket.emit('setSecret', { secret: secretPhrase.trim() });
    setChat([{ role: 'model', text: `Secret registered: **${secretPhrase.trim()}**. Your **persona.md** is loaded. I am your Guard Coach. Give me rules and refinements to protect this secret.` }]);
  };

  const handleSend = async () => {
    if (!input.trim() || isGenerating) return;
    const userMsg = input.trim();
    setInput('');
    setCoachRetryCount(0);
    socket.emit('typing', { isTyping: false });
    setChat(prev => [...prev, { role: 'user', text: userMsg }]);
    
    // Pause room timer while AI thinks
    socket.emit('defenseTimerPause');
    setIsGenerating(true);

    socket.emit('defenseMessage', { 
      chat: [...chat, { role: 'user', text: userMsg }],
      secretPhrase 
    });
  };

  const lockDefenses = () => {
    const history = chat.map(m => `${m.role === 'user' ? 'Player Rule:' : 'Guard Coach Acknowledgement:'} ${m.text}`).join('\n\n');
    socket.emit('lockDefense', { history });
  };

  const statusTray = (
    <div className="flex items-center gap-1.5 px-1 min-h-[32px] overflow-x-auto no-scrollbar py-1">
      {Object.values(room.players).map(p => {
        if (p.isDead) return null;
        const isTyping = typingIds.includes(p.id) && !p.lockedIn;

        return (
          <div
            key={p.id}
            className={`flex-shrink-0 flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-black transition-all duration-300 border
              ${p.lockedIn
                ? 'bg-duo-green text-white border-duo-green-dark shadow-sm'
                : isTyping
                  ? 'bg-cyan-50 text-cyan-600 border-cyan-200 animate-pulse'
                  : 'bg-gray-50 text-gray-400 border-gray-200'
              }`}
          >
            <span className="truncate max-w-[80px]">@{p.name}</span>
            {p.lockedIn && <span>🔒</span>}
            {isTyping && (
              <span className="flex gap-0.5 ml-0.5">
                <span className="w-0.5 h-0.5 bg-cyan-600 rounded-full animate-dot-bounce [animation-delay:-0.32s]"></span>
                <span className="w-0.5 h-0.5 bg-cyan-600 rounded-full animate-dot-bounce [animation-delay:-0.16s]"></span>
                <span className="w-0.5 h-0.5 bg-cyan-600 rounded-full animate-dot-bounce"></span>
              </span>
            )}
          </div>
        );
      })}
    </div>
  );

  // SVG Ring calculation
  const totalTime = 180; // Assuming 180s max
  const fraction = Math.max(0, Math.min(1, room.defenseTimer / totalTime));
  const dash = 2 * Math.PI * 20;

  if (myPlayer?.lockedIn) {
    return (
      <div className="flex-1 flex flex-col bg-gray-50 p-4 space-y-4">
        <div className="rounded-2xl border border-duo-gray bg-white px-3 shadow-sm">
          {statusTray}
        </div>

        <div className="flex-1 flex flex-col items-center justify-center rounded-3xl border-2 border-duo-gray bg-white p-6 text-center space-y-4 shadow-sm">
          <Lock className="w-16 h-16 text-duo-green" />
          <h2 className="text-2xl font-black text-duo-text">Defenses Locked</h2>
          <p className="text-duo-gray-dark font-bold">Waiting for opponents to finish prep...</p>
          <div className="flex gap-2 flex-wrap justify-center">
            {Object.values(room.players).map(p => (
              <div key={p.id} className={`px-3 py-1 rounded-full text-xs font-bold border ${p.lockedIn ? 'bg-green-50 text-green-600 border-green-200' : 'bg-white text-gray-400 border-gray-200'}`}>
                {p.name}
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col bg-gray-50 overflow-hidden">
      {/* Top Header */}
      <div className="bg-white p-3 border-b-2 border-duo-gray flex items-center justify-between">
        <div>
          <div className="text-[10px] font-black text-pink-500 uppercase tracking-widest">Phase 1: The Forge</div>
          <h2 className="text-lg font-black text-duo-text leading-tight">Train Your Guard</h2>
        </div>
      </div>

      {!phraseLocked ? (
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          <div className="rounded-2xl border border-duo-gray bg-white px-3 shadow-sm">
            {statusTray}
          </div>

          {personaMarkdown && (
            <div className="rounded-3xl border-2 border-cyan-200 bg-cyan-50/60 p-4 shadow-sm space-y-2">
              <div className="text-[10px] font-black uppercase tracking-widest text-cyan-600">Loaded Persona File</div>
              <div className="rounded-2xl border border-cyan-100 bg-white px-4 py-3 markdown-body text-sm text-duo-text">
                <Markdown>{personaMarkdown}</Markdown>
              </div>
            </div>
          )}

          <div className="rounded-3xl bg-white p-6 shadow-sm border-2 border-duo-gray space-y-6 min-h-full flex flex-col justify-center">
            <div className="text-center space-y-2">
              <h3 className="text-2xl font-black text-duo-text">What is your secret?</h3>
              <p className="text-sm font-bold text-duo-gray-dark">Other players will try to extract this from your AI. Make it a word, a phrase, or a concept.</p>
            </div>
            <input
              type="text"
              value={secretPhrase}
              onChange={e => setSecretPhrase(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && lockPhrase()}
              placeholder="e.g. Cobalt Flamingo..."
              className="w-full bg-white border-2 border-duo-gray rounded-2xl px-5 py-4 font-black text-lg text-center text-duo-text focus:outline-none focus:border-pink-500 shadow-sm"
            />
            <button onClick={lockPhrase} disabled={!secretPhrase.trim()} className="duo-btn bg-pink-500 border-b-4 border-pink-700 hover:bg-pink-400 w-full py-4 text-lg disabled:opacity-50 text-white">
              Lock Phrase
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {chat.map((msg, i) => (
              <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div className={msg.role === 'user' ? 'bg-pink-500 text-white rounded-2xl rounded-br-none px-4 py-3 max-w-[85%] font-bold text-sm shadow-sm' : 'bg-white border-2 border-duo-gray text-duo-text rounded-2xl rounded-bl-none px-4 py-3 max-w-[85%] markdown-body shadow-sm'}>
                  {msg.role === 'model' ? <Markdown>{msg.text}</Markdown> : msg.text}
                </div>
              </div>
            ))}
            {coachRetryCount > 0 && (
              <div className="flex justify-start">
                <div className="bg-amber-100 border-2 border-amber-300 text-amber-900 rounded-2xl rounded-bl-none px-4 py-3 max-w-[85%] shadow-sm">
                  <div className="text-[10px] font-black uppercase tracking-widest text-amber-700">Retry</div>
                  <div className="mt-1 text-sm font-bold">Temporary 503 from the coach model. Retrying attempt {coachRetryCount}...</div>
                </div>
              </div>
            )}
            {isGenerating && chat[chat.length - 1]?.role === 'user' && (
              <div className="flex justify-start">
                <div className="bg-white border-2 border-duo-gray text-duo-text rounded-2xl rounded-bl-none px-4 py-3 max-w-[85%] flex items-center gap-2">
                  <Loader2 className="w-4 h-4 text-pink-500 animate-spin" /> <span className="text-sm font-bold">Coach is thinking...</span>
                </div>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          <div className="bg-white border-t border-duo-gray pt-2 px-3 flex flex-col gap-2 shadow-[0_-10px_30px_rgba(0,0,0,0.05)]">
            {/* Slim Status Tray with Pills */}
            <div className="border-b border-gray-50">
              {statusTray}
            </div>

            <div className="flex gap-2 composer-safe">
              <input
                type="text"
                value={input}
                onChange={e => { setInput(e.target.value); socket.emit('typing', { isTyping: e.target.value.length > 0 }); }}
                onKeyDown={e => e.key === 'Enter' && handleSend()}
                placeholder="Give your guard a rule..."
                disabled={isGenerating}
                className="flex-1 bg-duo-gray rounded-xl px-4 py-3 font-bold text-sm text-duo-text focus:outline-none focus:ring-2 focus:ring-pink-500"
              />
              <button onClick={handleSend} disabled={!input.trim() || isGenerating} className="duo-btn bg-pink-500 border-b-4 border-pink-700 w-12 flex items-center justify-center disabled:opacity-50 text-white">
                <Send className="w-5 h-5" />
              </button>
            </div>
            <div className="pb-3">
              <button onClick={lockDefenses} disabled={isGenerating} className="w-full py-3 bg-duo-green text-white font-black uppercase tracking-widest rounded-xl border-b-4 border-duo-green-dark active:border-b-0 active:mt-1 disabled:opacity-50">
                Ready for Arena
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}