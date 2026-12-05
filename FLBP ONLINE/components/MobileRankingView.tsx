import React, { useState } from 'react';
import { useTranslation } from '../App';

type RankingView = 'all' | 'single';
const storageKey = 'flbp_mobile_ranking_view';

export function useMobileRankingView() {
    const [view, setView] = useState<RankingView>(() => {
        try {
            return localStorage.getItem(storageKey) === 'single' ? 'single' : 'all';
        } catch {
            return 'all';
        }
    });
    function chooseView(next: RankingView) {
        setView(next);
        try {
            localStorage.setItem(storageKey, next);
        } catch {
            // The selected view still works when storage is unavailable.
        }
    }
    return { view, chooseView };
}

export function MobileRankingView({ view, chooseView }: ReturnType<typeof useMobileRankingView>) {
    const { t } = useTranslation();
    return (
        <div role="group" aria-label={t('ranking_view')} className="col-span-2 flex w-full gap-1 rounded-xl bg-slate-100 p-1 sm:hidden">
            {(['all', 'single'] as const).map(mode => (
                <button key={mode} type="button" aria-pressed={view === mode} onClick={() => chooseView(mode)}
                    className={`min-h-[44px] flex-1 rounded-lg px-2 text-sm font-bold focus-visible:outline-blue-600 ${view === mode ? 'bg-white text-slate-950 shadow-sm' : 'text-slate-600'}`}>
                    {t(mode === 'all' ? 'ranking_all_data' : 'ranking_single_value')}
                </button>
            ))}
        </div>
    );
}
