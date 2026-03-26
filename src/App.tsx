/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, Component, useRef } from 'react';
import { 
  collection, 
  query, 
  where, 
  getDocs, 
  addDoc, 
  updateDoc, 
  setDoc,
  doc, 
  onSnapshot, 
  Timestamp,
  getDocFromServer,
  writeBatch,
  orderBy,
  limit
} from 'firebase/firestore';
import { 
  signInWithPopup, 
  GoogleAuthProvider, 
  onAuthStateChanged, 
  User,
  signOut
} from 'firebase/auth';
import { GoogleGenAI, Modality } from "@google/genai";
import { db, auth } from './firebase';
import { 
  ResponsiveContainer, 
  AreaChart, 
  Area, 
  XAxis, 
  YAxis, 
  Tooltip, 
  CartesianGrid 
} from 'recharts';
import { 
  BookOpen, 
  Brain, 
  Volume2, 
  CheckCircle2, 
  XCircle, 
  RefreshCw, 
  Download,
  Play, 
  History,
  Settings,
  LogOut,
  ChevronRight,
  Star,
  AlertCircle,
  Timer,
  Award,
  Clock,
  BarChart3,
  Trophy
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

// --- Types ---
interface Word {
  id: string;
  word: string;
  translation: string;
  example: string;
  partOfSpeech: string;
  level: string;
}

interface UserProgress {
  id: string;
  userId: string;
  wordId: string;
  status: 'new' | 'learning' | 'mastered';
  level: number;
  mistakeCount: number;
  lastReviewed?: Timestamp;
  nextReview?: Timestamp;
}

// --- Constants ---
const GENAI_MODEL = "gemini-3-flash-preview";
const TTS_MODEL = "gemini-2.5-flash-preview-tts";

// --- Error Handling ---
enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  }
}

function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData.map(provider => ({
        providerId: provider.providerId,
        displayName: provider.displayName,
        email: provider.email,
        photoUrl: provider.photoURL
      })) || []
    },
    operationType,
    path
  }
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  render() {
    if (this.state.hasError) {
      let errorMessage = "發生了預期之外的錯誤。";
      try {
        const parsed = JSON.parse(this.state.error?.message || "");
        if (parsed.error && parsed.error.includes("insufficient permissions")) {
          errorMessage = "權限不足。請確認您已登入且擁有存取此資料的權限。";
        }
      } catch (e) {
        // Not a JSON error
      }

      return (
        <div className="min-h-screen bg-[#F5F5F0] flex items-center justify-center p-6 text-center">
          <div className="max-w-md w-full bg-white rounded-[32px] p-10 shadow-xl">
            <AlertCircle className="w-16 h-16 text-red-500 mx-auto mb-6" />
            <h2 className="text-2xl font-serif font-bold mb-4">糟糕！出錯了</h2>
            <p className="text-[#5A5A40] mb-8">{errorMessage}</p>
            <button 
              onClick={() => window.location.reload()}
              className="bg-[#5A5A40] text-white rounded-full px-8 py-3 font-medium hover:bg-[#4A4A30]"
            >
              重新整理頁面
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function AppWrapper() {
  return (
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
}

function App() {
  const [user, setUser] = useState<User | null>(null);
  const [words, setWords] = useState<Word[]>([]);
  const [progress, setProgress] = useState<Record<string, UserProgress>>({});
  const [loading, setLoading] = useState(true);
  const [gameMode, setGameMode] = useState<'menu' | 'quiz' | 'review' | 'summary' | 'report' | 'leaderboard'>('menu');
  const [leaderboardData, setLeaderboardData] = useState<any[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [currentQuizIndex, setCurrentQuizIndex] = useState(0);
  const [quizWords, setQuizWords] = useState<Word[]>([]);
  const [showResult, setShowResult] = useState(false);
  const [isCorrect, setIsCorrect] = useState<boolean | null>(null);
  const [selectedAnswer, setSelectedAnswer] = useState<string | null>(null);
  const [options, setOptions] = useState<string[]>([]);
  const [isSeeding, setIsSeeding] = useState(false);
  const [seedProgress, setSeedProgress] = useState({ current: 0, total: 1200 });
  const [error, setError] = useState<string | null>(null);
  const [quizStartTime, setQuizStartTime] = useState<number | null>(null);
  const [quizDuration, setQuizDuration] = useState<number | null>(null);
  const [quizScore, setQuizScore] = useState(0);
  const autoNextTimer = useRef<NodeJS.Timeout | null>(null);
  const unsubscribeRef = useRef<(() => void) | null>(null);

  // --- Firebase Auth ---
  useEffect(() => {
    const testConnection = async () => {
      try {
        await getDocFromServer(doc(db, 'words', 'connection-test'));
      } catch (error) {
        if (error instanceof Error && error.message.includes('the client is offline')) {
          console.error("Please check your Firebase configuration.");
          setError("Firebase 設定錯誤，請檢查您的連線。");
        }
      }
    };
    testConnection();

    const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      setUser(user);
      if (user) {
        fetchData(user.uid);
      } else {
        // Cleanup on logout
        if (unsubscribeRef.current) {
          unsubscribeRef.current();
          unsubscribeRef.current = null;
        }
        setWords([]);
        setProgress({});
        setLoading(false);
      }
    });
    return () => {
      unsubscribeAuth();
      if (unsubscribeRef.current) {
        unsubscribeRef.current();
      }
    };
  }, []);

  const login = async () => {
    try {
      const provider = new GoogleAuthProvider();
      await signInWithPopup(auth, provider);
    } catch (err) {
      console.error("Login Error:", err);
      setError("登入失敗，請稍後再試。");
    }
  };

  const logout = () => signOut(auth);

  // --- Data Fetching ---
  const fetchData = async (uid: string) => {
    // Cleanup previous subscription if any
    if (unsubscribeRef.current) {
      unsubscribeRef.current();
      unsubscribeRef.current = null;
    }

    setLoading(true);
    try {
      // Fetch words
      let wordsSnap;
      try {
        wordsSnap = await getDocs(collection(db, 'words'));
      } catch (err) {
        // Only handle error if we are still logged in
        if (auth.currentUser) {
          handleFirestoreError(err, OperationType.GET, 'words');
        }
        return;
      }
      const wordsList = wordsSnap.docs.map(doc => ({ id: doc.id, ...doc.data() } as Word));
      setWords(wordsList);

      // Fetch progress (real-time)
      const path = 'userProgress';
      const q = query(collection(db, path), where('userId', '==', uid));
      const unsubscribe = onSnapshot(q, (snapshot) => {
        const progMap: Record<string, UserProgress> = {};
        snapshot.docs.forEach(doc => {
          const data = doc.data() as UserProgress;
          progMap[data.wordId] = { id: doc.id, ...data };
        });
        setProgress(progMap);
        setLoading(false);
      }, (err) => {
        // Only handle error if we are still logged in and it's not a logout event
        if (auth.currentUser) {
          handleFirestoreError(err, OperationType.GET, path);
        }
      });

      unsubscribeRef.current = unsubscribe;
    } catch (err) {
      if (auth.currentUser) {
        console.error("Fetch Data Error:", err);
        setError("載入資料失敗。");
      }
      setLoading(false);
    }
  };

  const fetchLeaderboard = () => {
    const path = 'userStats';
    const q = query(
      collection(db, path),
      orderBy('masteredCount', 'desc'),
      limit(20)
    );
    
    return onSnapshot(q, (snapshot) => {
      const leaderboard = snapshot.docs.map(doc => doc.data());
      setLeaderboardData(leaderboard);
    }, (err) => {
      if (auth.currentUser) {
        handleFirestoreError(err, OperationType.GET, path);
      }
      console.error("Fetch Leaderboard Error:", err);
      setError("載入排名失敗。");
    });
  };

  const updateUserStats = async () => {
    if (!user) return;
    try {
      const userStatsRef = doc(db, 'userStats', user.uid);
      await setDoc(userStatsRef, {
        userId: user.uid,
        displayName: user.displayName || '匿名高手',
        photoURL: user.photoURL || '',
        masteredCount: stats.mastered,
        lastUpdated: Timestamp.now()
      }, { merge: true });
    } catch (err) {
      console.error("Update User Stats Error:", err);
    }
  };

  useEffect(() => {
    if (gameMode === 'leaderboard') {
      const unsubscribe = fetchLeaderboard();
      return () => unsubscribe();
    }
  }, [gameMode]);

  // --- Database Initialization (Gemini) ---
  const initializeLibrary = async () => {
    if (!user) return;
    setIsSeeding(true);
    setError(null);
    setSeedProgress({ current: 0, total: 1200 });

    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
      const BATCH_SIZE = 100;
      const TOTAL_TARGET = 1200;
      let currentCount = words.length;

      while (currentCount < TOTAL_TARGET) {
        const remaining = TOTAL_TARGET - currentCount;
        const countToFetch = Math.min(BATCH_SIZE, remaining);
        
        const existingWordNames = words.map(w => w.word.toLowerCase());
        const excludeList = existingWordNames.length > 0 ? `。請避開以下已有的單字：${existingWordNames.slice(-100).join(', ')}。` : "";

        const response = await ai.models.generateContent({
          model: GENAI_MODEL,
          contents: `請提供 ${countToFetch} 個國中會考必背單字（1200單字中的一部分），以 JSON 格式返回，包含：word, translation, example (英文例句), partOfSpeech, level (A/B/C)。格式如下：[{word: 'apple', translation: '蘋果', example: 'I like apples.', partOfSpeech: 'noun', level: 'A'}]。請確保 JSON 格式正確${excludeList}`,
          config: { responseMimeType: "application/json" }
        });

        const text = response.text || "[]";
        const data = JSON.parse(text);
        
        if (!Array.isArray(data) || data.length === 0) break;

        // Filter out duplicates
        const newWords = data.filter(item => !existingWordNames.includes(item.word.toLowerCase()));

        if (newWords.length > 0) {
          const batch = writeBatch(db);
          newWords.forEach(item => {
            const docRef = doc(collection(db, 'words'));
            batch.set(docRef, item);
          });
          await batch.commit();
          currentCount += newWords.length;
          setSeedProgress({ current: currentCount, total: TOTAL_TARGET });
          
          // Local update to avoid re-fetching everything
          const wordsSnap = await getDocs(collection(db, 'words'));
          const wordsList = wordsSnap.docs.map(doc => ({ id: doc.id, ...doc.data() } as Word));
          setWords(wordsList);
        } else {
          // If AI keeps giving duplicates, stop to avoid infinite loop
          break;
        }
      }
      
      setError(null);
    } catch (err) {
      console.error("Init Error:", err);
      setError("初始化單字庫失敗，請檢查網路連線或 API 金鑰。");
    } finally {
      setIsSeeding(false);
    }
  };

  // --- TTS & Sound Effects ---
  const playEffect = (type: 'wrong') => {
    console.log(`Playing effect: ${type}`);
    
    try {
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioContextClass) throw new Error('AudioContext not supported');
      
      const ctx = new AudioContextClass();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      
      osc.connect(gain);
      gain.connect(ctx.destination);
      
      // Low-pitched buzzer for "wrong"
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(220, ctx.currentTime); // A3
      osc.frequency.linearRampToValueAtTime(110, ctx.currentTime + 0.2); // A2
      
      gain.gain.setValueAtTime(0, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0.1, ctx.currentTime + 0.05);
      gain.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.4);
      
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.4);
      
      if ('vibrate' in navigator) navigator.vibrate(200);
      
      // Auto-close context to save resources
      setTimeout(() => ctx.close(), 1000);
      
    } catch (error) {
      console.warn(`Native audio play failed for ${type}:`, error);
      
      // Final fallback: Use TTS if AudioContext fails
      if ('speechSynthesis' in window) {
        const utterance = new SpeechSynthesisUtterance("Incorrect");
        utterance.lang = 'en-US';
        utterance.rate = 1.8;
        window.speechSynthesis.speak(utterance);
      }
    }
  };

  const playSound = (text: string) => {
    try {
      // 1. Try using a public dictionary audio resource (American English)
      const audioUrl = `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(text)}&type=2`;
      const audio = new Audio(audioUrl);
      
      audio.play().catch(() => {
        // 2. Fallback to Browser's built-in SpeechSynthesis if audio file fails
        if ('speechSynthesis' in window) {
          const utterance = new SpeechSynthesisUtterance(text);
          utterance.lang = 'en-US';
          utterance.rate = 0.9;
          window.speechSynthesis.speak(utterance);
        }
      });
    } catch (err) {
      console.error("TTS Error:", err);
    }
  };

  // --- Game Logic ---
  const startQuiz = (mode: 'all' | 'mistakes') => {
    let pool = words;
    const QUIZ_SIZE = 20;

    if (mode === 'mistakes') {
      pool = words.filter(w => (progress[w.id]?.level || 0) < 0);
    }

    if (pool.length < 4) {
      setError(mode === 'mistakes' ? "你目前沒有錯誤的單字，請先練習！" : "單字庫不足，請先生成單字。");
      return;
    }

    let selected: Word[] = [];
    
    if (mode === 'all') {
      // Logic:
      // Level >= 3: No selection
      // Level < 0: 50% (10 questions)
      // Level 0~2: Remaining (10 questions)
      
      const levelNeg = pool.filter(w => (progress[w.id]?.level || 0) < 0);
      const levelMid = pool.filter(w => {
        const lvl = progress[w.id]?.level || 0;
        return lvl >= 0 && lvl <= 2;
      });

      // Shuffle both
      const shuffledNeg = [...levelNeg].sort(() => 0.5 - Math.random());
      const shuffledMid = [...levelMid].sort(() => 0.5 - Math.random());

      // Take up to 10 from Neg
      const negCount = Math.min(10, shuffledNeg.length);
      selected = shuffledNeg.slice(0, negCount);

      // Take remaining from Mid to reach 20
      const midNeeded = QUIZ_SIZE - selected.length;
      selected = [...selected, ...shuffledMid.slice(0, midNeeded)];

      // If still not enough, fill from Neg again if possible
      if (selected.length < QUIZ_SIZE) {
        const stillNeeded = QUIZ_SIZE - selected.length;
        const extraNeg = shuffledNeg.slice(negCount, negCount + stillNeeded);
        selected = [...selected, ...extraNeg];
      }
      
      // Final shuffle of the selected 20
      selected = selected.sort(() => 0.5 - Math.random());
    } else {
      // mistakes mode: just take up to 20 from pool
      selected = [...pool].sort(() => 0.5 - Math.random()).slice(0, QUIZ_SIZE);
    }

    if (selected.length === 0) {
      setError("沒有符合條件的單字可供測驗。");
      return;
    }

    setQuizWords(selected);
    setCurrentQuizIndex(0);
    setQuizScore(0);
    setQuizStartTime(Date.now());
    setGameMode('quiz');
    setupQuestion(selected[0], words);
  };

  const setupQuestion = (word: Word, pool: Word[]) => {
    const wrongOptions = pool
      .filter(w => w.id !== word.id)
      .sort(() => 0.5 - Math.random())
      .slice(0, 3)
      .map(w => w.translation);
    
    const allOptions = [...wrongOptions, word.translation].sort(() => 0.5 - Math.random());
    setOptions(allOptions);
    setShowResult(false);
    setIsCorrect(null);
    setSelectedAnswer(null);
  };

  const handleAnswer = async (answer: string) => {
    const currentWord = quizWords[currentQuizIndex];
    const correct = answer === currentWord.translation;
    if (correct) setQuizScore(prev => prev + 1);
    setIsCorrect(correct);
    setSelectedAnswer(answer);
    setShowResult(true);

    // Update Progress
    if (user) {
      const existing = progress[currentWord.id];
      const path = 'userProgress';
      const currentLevel = existing?.level || 0;
      let newLevel = correct ? currentLevel + 1 : currentLevel - 3;
      
      // Clamp level between -3 and 3
      newLevel = Math.max(-3, Math.min(3, newLevel));
      
      // Determine status based on new level
      let newStatus: 'mastered' | 'learning' | 'new' = 'learning';
      if (newLevel >= 2) newStatus = 'mastered';
      else if (newLevel < 0) newStatus = 'learning'; // Or 'new'? User said level -3~-1 is "錯誤單字"

      try {
        if (existing) {
          await updateDoc(doc(db, path, existing.id), {
            mistakeCount: correct ? existing.mistakeCount : existing.mistakeCount + 1,
            level: newLevel,
            status: newStatus,
            lastReviewed: Timestamp.now(),
            nextReview: Timestamp.fromDate(new Date(Date.now() + (correct ? 86400000 * 3 : 86400000)))
          });
        } else {
          await addDoc(collection(db, path), {
            userId: user.uid,
            wordId: currentWord.id,
            status: newStatus,
            level: newLevel,
            mistakeCount: correct ? 0 : 1,
            lastReviewed: Timestamp.now(),
            nextReview: Timestamp.fromDate(new Date(Date.now() + (correct ? 86400000 * 3 : 86400000)))
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, path);
      }
    }

    if (correct) {
      playSound(currentWord.word);
    } else {
      playEffect('wrong');
    }
  };

  const nextQuestion = () => {
    if (autoNextTimer.current) {
      clearTimeout(autoNextTimer.current);
      autoNextTimer.current = null;
    }
    if (currentQuizIndex + 1 < quizWords.length) {
      const nextIdx = currentQuizIndex + 1;
      setCurrentQuizIndex(nextIdx);
      setupQuestion(quizWords[nextIdx], words);
    } else {
      if (quizStartTime) {
        setQuizDuration(Date.now() - quizStartTime);
      }
      setGameMode('summary');
    }
  };

  // --- Auto-advance Quiz ---
  useEffect(() => {
    if (showResult && gameMode === 'quiz' && isCorrect === true) {
      autoNextTimer.current = setTimeout(() => {
        nextQuestion();
      }, 3000);
    }
    return () => {
      if (autoNextTimer.current) {
        clearTimeout(autoNextTimer.current);
      }
    };
  }, [showResult, gameMode, isCorrect]);

  // --- Stats ---
  const stats = useMemo(() => {
    const progressList = Object.values(progress) as UserProgress[];
    const mastered = progressList.filter(p => p.level >= 2).length;
    const learning = progressList.filter(p => p.level >= 0 && p.level <= 1).length;
    const mistakes = progressList.filter(p => p.level < 0).length;
    return { mastered, learning, mistakes };
  }, [progress]);

  const exportLibrary = () => {
    const dataStr = JSON.stringify(words, null, 2);
    const dataUri = 'data:application/json;charset=utf-8,'+ encodeURIComponent(dataStr);
    
    const exportFileDefaultName = `vocabulary_library_${new Date().toISOString().split('T')[0]}.json`;
    
    const linkElement = document.createElement('a');
    linkElement.setAttribute('href', dataUri);
    linkElement.setAttribute('download', exportFileDefaultName);
    linkElement.click();
  };

  useEffect(() => {
    if (user && stats.mastered > 0) {
      updateUserStats();
    }
  }, [stats.mastered, user]);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F5F5F0] flex items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <RefreshCw className="w-12 h-12 text-[#5A5A40] animate-spin" />
          <p className="font-serif italic text-[#5A5A40]">載入中...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-[#F5F5F0] flex flex-col items-center justify-center p-6 text-center">
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="max-w-md w-full bg-white rounded-[32px] p-10 shadow-xl shadow-black/5"
        >
          <div className="w-20 h-20 bg-white rounded-full flex items-center justify-center mx-auto mb-8 shadow-sm overflow-hidden">
            <img src="/word_1200_64x64.png" alt="Logo" className="w-full h-full object-contain" referrerPolicy="no-referrer" />
          </div>
          <h1 className="text-4xl font-serif font-bold text-[#1a1a1a] mb-4">會考單字王</h1>
          <p className="text-[#5A5A40] mb-10 text-lg">準備國中會考 1200 單字的最佳夥伴</p>
          <button 
            onClick={login}
            className="w-full bg-[#5A5A40] text-white rounded-full py-4 text-lg font-medium hover:bg-[#4A4A30] transition-colors flex items-center justify-center gap-3"
          >
            使用 Google 登入
          </button>
        </motion.div>
      </div>
    );
  }

  const level = Math.floor(stats.mastered / 50) + 1;
  const nextLevelXP = level * 50;

  const mockHistoryData = [
    { day: 'Mon', mastered: 10, learning: 20, mistakes: 5 },
    { day: 'Tue', mastered: 15, learning: 25, mistakes: 8 },
    { day: 'Wed', mastered: 25, learning: 30, mistakes: 4 },
    { day: 'Thu', mastered: 40, learning: 35, mistakes: 10 },
    { day: 'Fri', mastered: 55, learning: 40, mistakes: 6 },
    { day: 'Sat', mastered: 70, learning: 45, mistakes: 3 },
    { day: 'Sun', mastered: 85, learning: 50, mistakes: 7 },
  ];

  return (
    <div className="min-h-screen bg-[#b4d9e2] text-[#1a1a1a] font-sans border-[6px] border-[#e1e64c] rounded-[34px]" style={{ borderStyle: 'inset' }}>
      {/* Header */}
      <header className="max-w-4xl mx-auto p-4 md:p-6 flex items-center justify-between">
        <div className="flex items-center gap-2 md:gap-3">
          <div className="w-8 h-8 md:w-10 md:h-10 bg-white rounded-full flex items-center justify-center shadow-sm overflow-hidden">
            <img src="/word_1200_64x64.png" alt="Logo" className="w-full h-full object-contain" referrerPolicy="no-referrer" />
          </div>
          <div className="text-[20px] md:text-[28px] font-bold text-[#5A5A40]">
            👋 嗨 {user?.displayName?.split(' ')[0] || '你好'}！
          </div>
        </div>
        <div className="flex items-center gap-2 md:gap-4">
          <div className="hidden sm:flex items-center gap-2 bg-white px-3 py-1 md:px-4 md:py-2 rounded-full shadow-sm">
            <Star className="w-3 h-3 md:w-4 md:h-4 text-yellow-500 fill-yellow-500" />
            <span className="text-xs md:text-sm font-medium">{stats.mastered} / 1200</span>
          </div>
          <button onClick={logout} className="p-2 hover:bg-white rounded-full transition-colors">
            <LogOut className="w-4 h-4 md:w-5 md:h-5 text-[#5A5A40]" />
          </button>
        </div>
      </header>

      <main className="max-w-4xl mx-auto p-4 md:p-6">
        {error && (
          <div className="mb-6 bg-red-50 border border-red-200 text-red-600 px-4 py-3 rounded-2xl flex items-center gap-3">
            <AlertCircle className="w-5 h-5" />
            <p>{error}</p>
            <button onClick={() => setError(null)} className="ml-auto font-bold">×</button>
          </div>
        )}

        <AnimatePresence mode="wait">
          {gameMode === 'menu' && (
            <motion.div 
              key="menu"
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 20 }}
              className="grid grid-cols-1 md:grid-cols-2 gap-6"
            >
              {/* Stats Card */}
              <div className="bg-white rounded-[20px] p-6 shadow-xl shadow-black/5 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between mb-4">
                    <h2 className="text-[20px] font-serif font-bold text-[#1a1a1a]">🎯 等級 Lv.{level}</h2>
                    <span className="text-sm font-bold text-[#5A5A40]">{stats.mastered} / {nextLevelXP} XP</span>
                  </div>
                  
                  {/* XP Bar */}
                  <div className="h-[16px] bg-gray-100 rounded-full overflow-hidden mb-6 relative shadow-inner">
                    <motion.div 
                      initial={{ width: 0 }}
                      animate={{ width: `${(stats.mastered / nextLevelXP) * 100}%` }}
                      className="h-full bg-gradient-to-r from-blue-400 to-green-400"
                    />
                  </div>

                  <div className="flex items-center justify-between text-[13px] font-bold w-full px-2 border rounded-[7px]" style={{ borderStyle: 'groove' }}>
                    <div className="flex items-center gap-1 text-green-600">
                      <span>✔</span> 已熟:{stats.mastered}
                    </div>
                    <div className="flex items-center gap-1 text-blue-600">
                      <span>📖</span> 學習:{stats.learning}
                    </div>
                    <div className="flex items-center gap-1 text-red-600">
                      <span>❌</span> 錯誤:{stats.mistakes}
                    </div>
                  </div>
                </div>
              </div>

              {/* Main Actions */}
              <div className="space-y-6">
                {words.length === 0 ? (
                  <div className="bg-white rounded-[32px] p-10 shadow-sm border-2 border-dashed border-[#5A5A40]/20 flex flex-col items-center text-center">
                    <div className="w-16 h-16 bg-orange-50 rounded-full flex items-center justify-center mb-6">
                      <BookOpen className="w-8 h-8 text-orange-600" />
                    </div>
                    <h3 className="text-2xl font-serif font-bold mb-3">單字庫目前是空的</h3>
                    <p className="text-[#5A5A40] mb-8">點擊下方按鈕，一鍵匯入國中會考 1200 核心單字庫。</p>
                    <button 
                      onClick={initializeLibrary}
                      disabled={isSeeding}
                      className="w-full bg-[#5A5A40] text-white rounded-full py-4 font-medium hover:bg-[#4A4A30] transition-colors flex items-center justify-center gap-3"
                    >
                      {isSeeding ? (
                        <>
                          <RefreshCw className="w-5 h-5 animate-spin" />
                          正在初始化 ({seedProgress.current} / {seedProgress.total})
                        </>
                      ) : (
                        <>
                          <Play className="w-5 h-5" />
                          一鍵匯入 1200 核心單字庫
                        </>
                      )}
                    </button>
                  </div>
                ) : (
                  <>
                    <motion.button 
                      onClick={() => startQuiz('all')}
                      animate={{ scale: [1, 1.02, 1] }}
                      transition={{ duration: 2, repeat: Infinity, ease: "easeInOut" }}
                      whileHover={{ scale: 1.05 }}
                      whileTap={{ scale: 0.95 }}
                      className="w-full h-[120px] bg-gradient-to-br from-[#4F46E5] to-[#9333EA] rounded-[32px] p-4 shadow-lg shadow-indigo-500/20 hover:shadow-indigo-500/40 transition-all text-left group relative overflow-hidden flex flex-col justify-center"
                    >
                      {/* Decorative background element */}
                      <div className="absolute top-0 right-0 -mt-4 -mr-4 w-32 h-32 bg-white/10 rounded-full blur-2xl group-hover:bg-white/20 transition-colors" />
                      
                      <div className="relative z-10 text-center">
                        <h3 className="text-4xl font-serif font-bold text-white tracking-tight mb-2">🚀 今日挑戰</h3>
                        <p className="text-indigo-100 text-lg font-medium">隨機 20 題單字</p>
                      </div>
                    </motion.button>

                    <div className="bg-[#dcb790] rounded-[32px] p-8 shadow-sm">
                      <div className="flex items-center justify-between mb-6">
                        <div className="w-12 h-12 bg-purple-100 rounded-2xl flex items-center justify-center">
                          <Settings className="w-6 h-6 text-purple-600" />
                        </div>
                        <span className="text-[18px] font-bold uppercase tracking-widest text-[#7d5a19] border border-[#62922a] px-2 py-1 rounded">設定管理</span>
                      </div>
                      <h3 className="text-xl font-serif font-bold mb-4">目前單字量：{words.length} / 1200</h3>
                      
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
                        <button 
                          onClick={() => startQuiz('mistakes')}
                          className="aspect-square flex flex-col items-center justify-center rounded-[24px] bg-gradient-to-b from-green-300 to-emerald-500 border-4 border-white shadow-md hover:scale-105 active:scale-95 transition-all"
                        >
                          <RefreshCw className="w-8 h-8 text-white mb-1 drop-shadow-sm" />
                          <span className="text-sm font-bold text-white">錯題復仇</span>
                        </button>

                        <button 
                          onClick={() => setGameMode('leaderboard')}
                          className="aspect-square flex flex-col items-center justify-center rounded-[24px] bg-gradient-to-b from-rose-300 to-pink-500 border-4 border-white shadow-md hover:scale-105 active:scale-95 transition-all"
                        >
                          <Trophy className="w-8 h-8 text-white mb-1 drop-shadow-sm" />
                          <span className="text-sm font-bold text-white">高手過招</span>
                        </button>

                        <button 
                          onClick={() => setGameMode('report')}
                          className="aspect-square flex flex-col items-center justify-center rounded-[24px] bg-gradient-to-b from-purple-300 to-indigo-500 border-4 border-white shadow-md hover:scale-105 active:scale-95 transition-all"
                        >
                          <BarChart3 className="w-8 h-8 text-white mb-1 drop-shadow-sm" />
                          <span className="text-sm font-bold text-white">學習報告</span>
                        </button>

                        <button 
                          onClick={() => setGameMode('review')}
                          className="aspect-square flex flex-col items-center justify-center rounded-[24px] bg-gradient-to-b from-yellow-300 to-orange-400 border-4 border-white shadow-md hover:scale-105 active:scale-95 transition-all"
                        >
                          <BookOpen className="w-8 h-8 text-white mb-1 drop-shadow-sm" />
                          <span className="text-sm font-bold text-white">單字庫</span>
                        </button>
                      </div>

                      {words.length < 1200 && (
                        <button 
                          onClick={initializeLibrary}
                          disabled={isSeeding}
                          className="w-full border-2 border-[#5A5A40] text-[#5A5A40] rounded-full py-2 font-medium hover:bg-[#5A5A40] hover:text-white transition-all disabled:opacity-50 flex items-center justify-center gap-2"
                        >
                          {isSeeding ? (
                            <>
                              <RefreshCw className="w-4 h-4 animate-spin" />
                              正在同步 ({seedProgress.current}/1200)
                            </>
                          ) : (
                            <>
                              <RefreshCw className="w-4 h-4" />
                              繼續同步至 1200 單字
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            </motion.div>
          )}

          {gameMode === 'leaderboard' && (
            <motion.div 
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              className="bg-white rounded-[32px] p-8 shadow-xl"
            >
              <div className="flex items-center justify-between mb-8">
                <button onClick={() => setGameMode('menu')} className="text-[#5A5A40] hover:underline flex items-center gap-2">
                  <ChevronRight className="w-4 h-4 rotate-180" />
                  返回
                </button>
                <h2 className="text-[20px] leading-[32px] font-serif font-bold flex items-center gap-2">
                  <Trophy className="w-6 h-6 text-yellow-500" />
                  精熟排名
                </h2>
                <div className="w-20" /> {/* Spacer */}
              </div>

              <div className="space-y-4">
                {leaderboardData.length === 0 ? (
                  <div className="text-center py-12 text-[#5A5A40]">
                    目前尚無排名資料...
                  </div>
                ) : (
                  leaderboardData.map((entry, index) => (
                    <div 
                      key={entry.userId}
                      className={`flex items-center justify-between py-2 px-4 rounded-2xl border-2 h-[61px] ${
                        entry.userId === user?.uid ? 'border-yellow-400 bg-yellow-50' : 'border-[#F5F5F0]'
                      }`}
                    >
                      <div className="flex items-center gap-4">
                        <div className={`w-[26px] h-[26px] rounded-full flex items-center justify-center font-bold text-xs ${
                          index === 0 ? 'bg-yellow-400 text-white' :
                          index === 1 ? 'bg-slate-300 text-white' :
                          index === 2 ? 'bg-orange-400 text-white' :
                          'bg-[#F5F5F0] text-[#5A5A40]'
                        }`}>
                          {index + 1}
                        </div>
                        <div className="w-10 h-10 rounded-full bg-indigo-100 overflow-hidden border-2 border-white shadow-sm">
                          {entry.photoURL ? (
                            <img src={entry.photoURL} alt={entry.displayName} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-indigo-500 font-bold">
                              {entry.displayName.charAt(0)}
                            </div>
                          )}
                        </div>
                        <div>
                          <p className="font-bold text-[12px] leading-tight">{entry.displayName}</p>
                          {entry.userId === user?.uid && (
                            <span className="text-[10px] bg-yellow-200 text-yellow-800 px-2 py-0.5 rounded-full font-bold">您自己</span>
                          )}
                        </div>
                      </div>
                      <div className="text-right">
                        <p className="text-[19px] font-bold text-[#5A5A40] leading-none">{entry.masteredCount}</p>
                        <p className="text-[10px] text-[#5A5A40]/60 font-medium uppercase tracking-wider">精熟單字</p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </motion.div>
          )}

          {gameMode === 'report' && (
            <motion.div 
              key="report"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="max-w-2xl mx-auto"
            >
              <div className="bg-white rounded-[40px] p-8 shadow-xl shadow-black/5 mb-8">
                <div className="flex items-center justify-between mb-8">
                  <button onClick={() => setGameMode('menu')} className="text-[#5A5A40] hover:underline flex items-center gap-2">
                    <ChevronRight className="w-4 h-4 rotate-180" /> 返回
                  </button>
                  <h2 className="text-2xl font-serif font-bold">學習報告</h2>
                  <div className="w-10 h-10 bg-purple-100 rounded-full flex items-center justify-center">
                    <BarChart3 className="w-6 h-6 text-purple-600" />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-4 mb-8">
                  <div className="bg-green-50 p-4 rounded-2xl text-center">
                    <p className="text-xs font-bold text-green-600 uppercase mb-1">已熟</p>
                    <p className="text-2xl font-bold text-green-700">{stats.mastered}</p>
                  </div>
                  <div className="bg-blue-50 p-4 rounded-2xl text-center">
                    <p className="text-xs font-bold text-blue-600 uppercase mb-1">學習</p>
                    <p className="text-2xl font-bold text-blue-700">{stats.learning}</p>
                  </div>
                  <div className="bg-red-50 p-4 rounded-2xl text-center">
                    <p className="text-xs font-bold text-red-600 uppercase mb-1">錯誤</p>
                    <p className="text-2xl font-bold text-red-700">{stats.mistakes}</p>
                  </div>
                </div>

                <div className="h-[300px] w-full">
                  <h4 className="text-sm font-bold text-[#5A5A40] mb-4 uppercase tracking-wider">學習趨勢圖 (過去 7 日)</h4>
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={mockHistoryData}>
                      <defs>
                        <linearGradient id="colorMasteredReport" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#10B981" stopOpacity={0.3}/>
                          <stop offset="95%" stopColor="#10B981" stopOpacity={0}/>
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f0f0f0" />
                      <XAxis 
                        dataKey="day" 
                        axisLine={false} 
                        tickLine={false} 
                        tick={{ fontSize: 12, fill: '#9CA3AF' }} 
                      />
                      <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#9CA3AF' }} />
                      <Tooltip 
                        contentStyle={{ 
                          borderRadius: '16px', 
                          border: 'none', 
                          boxShadow: '0 20px 25px -5px rgb(0 0 0 / 0.1)',
                          fontSize: '14px'
                        }} 
                      />
                      <Area 
                        type="monotone" 
                        dataKey="mastered" 
                        stroke="#10B981" 
                        fillOpacity={1} 
                        fill="url(#colorMasteredReport)" 
                        strokeWidth={3}
                        name="已熟"
                      />
                      <Area 
                        type="monotone" 
                        dataKey="learning" 
                        stroke="#3B82F6" 
                        fill="transparent" 
                        strokeWidth={3}
                        name="學習"
                      />
                      <Area 
                        type="monotone" 
                        dataKey="mistakes" 
                        stroke="#EF4444" 
                        fill="transparent" 
                        strokeWidth={3}
                        name="錯誤"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </motion.div>
          )}

          {gameMode === 'summary' && (
            <motion.div 
              key="summary"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              className="max-w-md mx-auto text-center"
            >
              <div className="bg-white rounded-[40px] p-10 shadow-xl shadow-black/5 mb-8">
                <div className="w-20 h-20 bg-yellow-100 rounded-full flex items-center justify-center mx-auto mb-6">
                  <Award className="w-10 h-10 text-yellow-600" />
                </div>
                <h2 className="text-3xl font-serif font-bold mb-2">完成挑戰</h2>
                <p className="text-[#5A5A40] mb-8">太棒了，又往前邁進了一步！</p>
                
                <div className="grid grid-cols-2 gap-4 mb-8">
                  <div className="bg-[#F5F5F0] rounded-3xl p-4">
                    <div className="flex items-center justify-center gap-2 text-[#5A5A40] mb-1">
                      <CheckCircle2 className="w-4 h-4" />
                      <span className="text-xs font-bold uppercase tracking-wider">答對題數</span>
                    </div>
                    <p className="text-2xl font-bold" style={{ color: '#4ba251' }}>{quizScore} / {quizWords.length}</p>
                  </div>
                  <div className="bg-[#F5F5F0] rounded-3xl p-4">
                    <div className="flex items-center justify-center gap-2 text-[#5A5A40] mb-1">
                      <Timer className="w-4 h-4" />
                      <span className="text-xs font-bold uppercase tracking-wider">花費時間</span>
                    </div>
                    <p className="text-2xl font-bold" style={{ color: '#9b5151' }}>
                      {quizDuration ? `${Math.floor(quizDuration / 60000)}分 ${Math.floor((quizDuration % 60000) / 1000)}秒` : '--'}
                    </p>
                  </div>
                </div>

                <button 
                  onClick={() => setGameMode('menu')}
                  className="w-full bg-[#5A5A40] text-white rounded-full py-4 text-lg font-medium hover:bg-[#4A4A30] transition-colors"
                >
                  返回
                </button>
              </div>
            </motion.div>
          )}

          {gameMode === 'review' && (
            <motion.div 
              key="review"
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
            >
                <div className="flex flex-col md:flex-row justify-between items-center mb-8 gap-4">
                  <div className="flex items-center gap-4 self-start">
                    <button onClick={() => setGameMode('menu')} className="text-[#5A5A40] hover:underline flex items-center gap-2">
                      <ChevronRight className="w-4 h-4 rotate-180" /> 返回
                    </button>
                    <button 
                      onClick={exportLibrary}
                      className="flex items-center gap-2 px-4 py-1.5 rounded-full border border-[#5A5A40] text-[#5A5A40] text-sm font-medium hover:bg-[#5A5A40] hover:text-white transition-all"
                    >
                      <Download className="w-4 h-4" />
                      匯出 JSON
                    </button>
                  </div>
                  <div className="relative w-full md:w-64">
                  <input 
                    type="text" 
                    placeholder="搜尋單字..." 
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="bg-white rounded-full px-6 py-2 border border-gray-200 focus:outline-none focus:ring-2 focus:ring-[#5A5A40] w-full"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {words
                  .filter(w => w.word.toLowerCase().includes(searchTerm.toLowerCase()) || w.translation.includes(searchTerm))
                  .map(word => (
                    <div key={word.id} className="bg-white rounded-[24px] p-6 shadow-sm flex items-center justify-between group">
                      <div>
                        <div className="flex items-center gap-3 mb-1">
                          <h3 className="text-xl font-bold">{word.word}</h3>
                          <span className="text-xs text-[#5A5A40] italic">[{word.partOfSpeech}]</span>
                        </div>
                        <p className="text-[#5A5A40]">{word.translation}</p>
                      </div>
                      <div className="flex items-center gap-4">
                        {progress[word.id]?.mistakeCount > 0 && (
                          <span className="bg-red-100 text-red-600 text-xs font-bold px-2 py-1 rounded-full">
                            {progress[word.id].mistakeCount} 次錯誤
                          </span>
                        )}
                        <button 
                          onClick={() => playSound(word.word)}
                          className="p-3 bg-[#F5F5F0] rounded-full hover:bg-gray-200 transition-colors opacity-0 group-hover:opacity-100"
                        >
                          <Volume2 className="w-4 h-4 text-[#5A5A40]" />
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            </motion.div>
          )}

          {gameMode === 'quiz' && (
            <motion.div 
              key="quiz"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="max-w-2xl mx-auto"
            >
              <div className="flex justify-between items-center mb-4 md:mb-8">
                <button onClick={() => setGameMode('menu')} className="text-[#5A5A40] text-sm hover:underline">結束測驗</button>
                <div className="bg-white px-3 py-1 rounded-full text-xs md:text-sm font-bold">
                  {currentQuizIndex + 1} / {quizWords.length}
                </div>
              </div>

              <div className="bg-white rounded-[24px] md:rounded-[40px] p-4 md:p-6 shadow-sm text-center mb-4 md:mb-8 relative overflow-hidden h-[120px] flex flex-col justify-center">
                <div className="absolute top-0 left-0 w-full h-1.5 md:h-2 bg-gray-100">
                  <motion.div 
                    className="h-full bg-[#5A5A40]"
                    initial={{ width: 0 }}
                    animate={{ width: `${((currentQuizIndex + 1) / quizWords.length) * 100}%` }}
                  />
                </div>

                <div className="flex items-center justify-center gap-4 mb-1">
                  <h2 className="text-2xl md:text-4xl font-bold tracking-tight">{quizWords[currentQuizIndex].word}</h2>
                  <button 
                    onClick={() => playSound(quizWords[currentQuizIndex].word)}
                    className="p-2 md:p-3 bg-[#F5F5F0] rounded-full hover:bg-gray-200 transition-colors"
                  >
                    <Volume2 className="w-4 h-4 md:w-5 md:h-5 text-[#5A5A40]" />
                  </button>
                </div>
                <p className="text-sm md:text-base text-[#5A5A40] italic">[{quizWords[currentQuizIndex].partOfSpeech}]</p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 md:gap-4">
                {options.map((option, idx) => (
                  <button
                    key={idx}
                    disabled={showResult}
                    onClick={() => handleAnswer(option)}
                    className={`
                      p-3 md:p-4 rounded-[16px] md:rounded-[24px] text-base md:text-lg font-medium transition-all text-left flex justify-between items-center h-[56px]
                      ${!showResult ? 'bg-white hover:bg-[#5A5A40] hover:text-white shadow-sm' : ''}
                      ${showResult && option === quizWords[currentQuizIndex].translation ? 'bg-green-500 text-white' : ''}
                      ${showResult && isCorrect === false && option === selectedAnswer ? 'bg-red-500 text-white' : ''}
                      ${showResult && option !== quizWords[currentQuizIndex].translation && option !== selectedAnswer ? 'opacity-50' : ''}
                    `}
                  >
                    <span className="truncate mr-2">{option}</span>
                    {showResult && option === quizWords[currentQuizIndex].translation && <CheckCircle2 className="w-5 h-5 md:w-6 md:h-6 shrink-0" />}
                  </button>
                ))}
              </div>

              {showResult && (
                <motion.div 
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="mt-4 md:mt-8 text-center"
                >
                  <div className="bg-white rounded-[20px] md:rounded-[32px] p-4 md:p-8 shadow-sm mb-4 md:mb-6">
                    <p className="text-xs md:text-[#5A5A40] mb-1 md:mb-2">例句：</p>
                    <p className="text-base md:text-xl font-verdana italic">"{quizWords[currentQuizIndex].example}"</p>
                  </div>
                  <button 
                    onClick={nextQuestion}
                    className="w-full md:w-auto bg-[#5A5A40] text-white rounded-full px-12 py-3 md:py-4 text-base md:text-lg font-medium hover:bg-[#4A4A30] transition-colors shadow-lg shadow-[#5A5A40]/20"
                  >
                    {currentQuizIndex + 1 === quizWords.length ? '查看結果' : '下一題'}
                  </button>
                </motion.div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      {/* Footer */}
      <footer className="max-w-4xl mx-auto p-12 text-center text-[#5A5A40]/60 text-sm">
        <p>© 2026 會考單字王 - 助你金榜題名</p>
      </footer>
    </div>
  );
}
