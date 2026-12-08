import { isSolanaAddress } from '@eq/core'
import { createRouter, createWebHistory } from 'vue-router'
import { useSession } from '../lib/useSession.ts'
import { useWallet } from '../lib/useWallet.ts'

declare module 'vue-router' {
  interface RouteMeta {
    title?: string
    /** Plans and the paper portfolio belong to a wallet: ask to connect before showing them. */
    requiresWallet?: boolean
    bare?: boolean
  }
}

export const router = createRouter({
  history: createWebHistory(),
  scrollBehavior: (_to, _from, saved) => saved ?? { top: 0 },
  routes: [
    { path: '/', name: 'home', component: () => import('../views/HomeView.vue'), meta: { title: 'Know your exit before you enter' } },
    { path: '/t/:mint', name: 'token', component: () => import('../views/TokenView.vue'), meta: { title: 'Token' } },
    { path: '/t/:mint/plan', name: 'plan-builder', component: () => import('../views/PlanBuilderView.vue'), meta: { title: 'Build a plan', requiresWallet: true } },
    { path: '/plans/:id', name: 'plan', component: () => import('../views/PlanView.vue'), meta: { title: 'Plan', requiresWallet: true } },
    { path: '/portfolio', name: 'portfolio', component: () => import('../views/PortfolioView.vue'), meta: { title: 'Paper portfolio', requiresWallet: true } },
    { path: '/accuracy', name: 'accuracy', component: () => import('../views/AccuracyView.vue'), meta: { title: 'Model accuracy' } },
    { path: '/methodology', name: 'methodology', component: () => import('../views/MethodologyView.vue'), meta: { title: 'Methodology' } },
    { path: '/:pathMatch(.*)*', name: 'not-found', component: () => import('../views/NotFoundView.vue'), meta: { title: 'Not found' } },
  ],
})

router.beforeEach(async (to) => {
  const mint = to.params.mint
  if (typeof mint === 'string' && !isSolanaAddress(mint)) {
    return { name: 'not-found', params: { pathMatch: to.path.slice(1).split('/') }, replace: true }
  }
  if (to.meta.requiresWallet) {
    const session = useSession()
    await session.ready
    if (!session.wallet.value) {
      const ok = await useWallet().requestWallet()
      if (!ok) return to.name === 'plan-builder' ? { name: 'token', params: { mint } } : { name: 'home' }
    }
  }
  return true
})

router.afterEach((to) => {
  document.title = to.name === 'home' ? 'ExitQueue: know your exit before you enter' : `${to.meta.title ?? 'ExitQueue'} · ExitQueue`
})
