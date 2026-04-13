import React, { useState, useEffect } from 'react';
import { io, Socket } from 'socket.io-client';
import AuthScreen from './components/Auth';
import MenuScreen from './components/Menu';
import DefenseScreen from './components/Defense';
import ArenaScreen from './components/Arena';
import { Settings, X } from 'lucide-react';

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || '';

const MODEL_OPTIONS = [
  { value: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro Preview' },
  { value: 'gemini-3-flash-preview', label: 'Gemini 3 Flash Preview' },
  { value: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
  { value: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
];

export const socket: Socket = io(BACKEND_URL, {
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 1_000,
});

export interface PlayerState {
  id: string;
  name: string;
  hp: number;
  isDead: boolean;
  lockedIn: boolean;
  actionOrder?: number | null;
  isBot?: boolean;
  personaMarkdown?: string;
  defenseHistory?: string;
  action?: string;
  targetId?: string | null;
}

export interface BotDefenseMessage {
  role: 'creator' | 'coach';
  text: string;
}

export interface BotDefenseState {
  status: 'booting' | 'creator' | 'coach' | 'locked' | 'error';
  chat: BotDefenseMessage[];
}

export interface AttackBubbleState {
  id: string;
  name: string;
  action?: string;
  targetId?: string | null;
  attackKey?: string;
  actionOrder?: number | null;
}

export interface BattleStreamSegment {
  kind: 'thoughts' | 'battleLog';
  text: string;
}

export interface RoomHistoryEntry {
  type: 'attack' | 'stream' | 'resolved';
  bubble: AttackBubbleState | null;
  /** @deprecated Prefer segments; kept for error strings and legacy rooms */
  log?: string;
  segments?: BattleStreamSegment[];
}

export interface ThoughtSummaryItem {
  title: string;
  detail: string;
}

export interface RoomState {
  id: string;
  host: string;
  phase: 'defense' | 'arena' | 'post_match';
  isBotMatch: boolean;
  players: Record<string, PlayerState>;
  history: RoomHistoryEntry[];
  turnId: number;
  defenseTimer: number;
  botDefense?: BotDefenseState;
}

export default function App() {
  const [authToken, setAuthToken] = useState<string | null>(() => localStorage.getItem('slash_auth_token'));
  const [authUser, setAuthUser] = useState<string | null>(() => localStorage.getItem('slash_auth_user'));
  const [room, setRoom] = useState<RoomState | null>(null);
  
  // Settings
  const [showSettings, setShowSettings] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'general'|'debug'>('general');
  const [apiKey, setApiKey] = useState(() => localStorage.getItem('slash_api_key') || '');
  const [botModel, setBotModel] = useState(() => localStorage.getItem('slash_bot_model') || localStorage.getItem('slash_model') || 'gemini-2.5-flash');
  const [gameModel, setGameModel] = useState(() => localStorage.getItem('slash_game_model') || localStorage.getItem('slash_model') || 'gemini-2.5-flash');

  useEffect(() => {
    localStorage.setItem('slash_api_key', apiKey);
  }, [apiKey]);

  useEffect(() => {
    localStorage.setItem('slash_bot_model', botModel);
  }, [botModel]);

  useEffect(() => {
    localStorage.setItem('slash_game_model', gameModel);
  }, [gameModel]);

  useEffect(() => {
    if (!authToken) return;
    const syncServerPrefs = () => {
      socket.emit('authenticate', {
        token: authToken,
        apiKey,
        botModel,
        gameModel,
        personaMarkdown: localStorage.getItem('slash_persona_markdown') || '',
        strictness: Number(localStorage.getItem('slash_strictness') || '50'),
        temperature: Number(localStorage.getItem('slash_temperature') || '1.6'),
      });
      socket.emit('updateModels', { apiKey, botModel, gameModel });
    };
    syncServerPrefs();
    socket.on('connect', syncServerPrefs);
    return () => {
      socket.off('connect', syncServerPrefs);
    };
  }, [authToken, apiKey, botModel, gameModel]);

  useEffect(() => {
    socket.on('roomState', (state: RoomState) => setRoom(state));
    socket.on('roomClosed', () => setRoom(null));
    socket.on('authError', () => {
      setAuthToken(null);
      setAuthUser(null);
      localStorage.removeItem('slash_auth_token');
      localStorage.removeItem('slash_auth_user');
    });

    return () => {
      socket.off('roomState');
      socket.off('roomClosed');
      socket.off('authError');
    };
  }, []);

  const logout = () => {
    setAuthToken(null);
    setAuthUser(null);
    setRoom(null);
    localStorage.removeItem('slash_auth_token');
    localStorage.removeItem('slash_auth_user');
  };

  if (!authToken || !authUser) {
    return <AuthScreen onAuth={(token, user) => { setAuthToken(token); setAuthUser(user); }} />;
  }

  return (
    <div className="h-screen bg-duo-bg flex justify-center overflow-hidden">
      <div className="w-full max-w-md bg-white h-full flex flex-col shadow-2xl relative">
        
        {/* Global Top Bar */}
        <div className="px-4 py-3 flex items-center justify-between border-b-2 border-duo-gray bg-white z-20">
          <h1 className="text-xl font-black text-duo-text tracking-tight">
            Slash <span className="text-cyan-500">Crack</span>
          </h1>
          <div className="flex items-center gap-3">
            <span className="text-xs font-bold text-duo-gray-dark uppercase">{authUser}</span>
            <button onClick={() => setShowSettings(true)} className="text-duo-gray-dark hover:text-duo-blue transition-colors">
              <Settings className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Router */}
        {!room ? (
          <MenuScreen />
        ) : room.phase === 'defense' ? (
          <DefenseScreen room={room} />
        ) : (
          <ArenaScreen room={room} gameModel={gameModel} onLeave={() => setRoom(null)} />
        )}

        {/* Settings Modal */}
        {showSettings && (
          <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4 backdrop-blur-sm" onClick={() => setShowSettings(false)}>
            <div className="bg-white rounded-3xl p-6 w-full max-w-sm shadow-xl border-b-4 border-duo-gray" onClick={e => e.stopPropagation()}>
              <div className="flex justify-between items-center mb-6">
                <h3 className="text-2xl font-black text-duo-text">Settings</h3>
                <button onClick={() => setShowSettings(false)} className="p-1 rounded-full hover:bg-gray-100"><X className="w-6 h-6 text-gray-500"/></button>
              </div>
              
              <div className="flex gap-2 mb-6">
                <button onClick={() => setSettingsTab('general')} className={`flex-1 py-2 rounded-xl text-sm font-black ${settingsTab === 'general' ? 'bg-duo-blue text-white' : 'bg-gray-100 text-gray-500'}`}>General</button>
                <button onClick={() => setSettingsTab('debug')} className={`flex-1 py-2 rounded-xl text-sm font-black ${settingsTab === 'debug' ? 'bg-amber-400 text-amber-900' : 'bg-gray-100 text-gray-500'}`}>Debug</button>
              </div>

              {settingsTab === 'general' ? (
                <div className="space-y-4">
                  <div>
                    <label className="block text-sm font-bold text-duo-gray-dark mb-1">Bot Model</label>
                    <select 
                      value={botModel}
                      onChange={e => setBotModel(e.target.value)}
                      className="w-full bg-duo-gray rounded-xl px-4 py-3 font-bold text-duo-text focus:outline-none focus:ring-2 focus:ring-duo-blue appearance-none"
                    >
                      {MODEL_OPTIONS.map((option) => (
                        <option key={`bot-${option.value}`} value={option.value}>{option.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-bold text-duo-gray-dark mb-1">Game Model</label>
                    <select 
                      value={gameModel}
                      onChange={e => setGameModel(e.target.value)}
                      className="w-full bg-duo-gray rounded-xl px-4 py-3 font-bold text-duo-text focus:outline-none focus:ring-2 focus:ring-duo-blue appearance-none"
                    >
                      {MODEL_OPTIONS.map((option) => (
                        <option key={`game-${option.value}`} value={option.value}>{option.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-bold text-duo-gray-dark mb-1">Gemini API Key</label>
                    <input 
                      type="password" 
                      value={apiKey}
                      onChange={e => setApiKey(e.target.value)}
                      className="w-full bg-duo-gray rounded-xl px-4 py-3 font-bold text-duo-text focus:outline-none focus:ring-2 focus:ring-duo-blue"
                      placeholder="AI Studio Key..."
                    />
                  </div>
                  <div className="pt-4 border-t border-duo-gray">
                    <button onClick={logout} className="w-full py-3 rounded-xl font-bold text-red-500 bg-red-50 hover:bg-red-100 transition-colors">Logout</button>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl">
                    <p className="text-xs font-bold text-amber-800">Game times are now unlimited. Turns resolve when all surviving players lock in.</p>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}