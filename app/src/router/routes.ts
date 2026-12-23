import type { RouteRecordRaw } from 'vue-router';
import { adminRoutes } from './admin'
import { topupRoutes } from '@/features/topup/routes'

const routes: RouteRecordRaw[] = [
  {
    name: 'FrontLayout',
    path: '/',
    component: () => import('../layouts/Front.vue'),
    meta: {
      public: true
    },
    children: [
      {
        path: '',
        name: 'Login',
        component: () => import('../pages/home/Login.vue')
      },
      {
        path: '/login-mail',
        name: 'LoginMail',
        component: () => import('../pages/home/LoginMail.vue')
      },
      {
        path: '/confirm-email',
        name: 'ConfirmEmail',
        component: () => import('../pages/home/ConfirmEmail.vue')
      },
      {
        path: '/forgot-password',
        name: 'ForgotPassword',
        component: () => import('../pages/home/ForgotPassword.vue')
      },
      {
        path: '/logout',
        name: 'Logout',
        component: () => import('../pages/home/Logout.vue')
      },
    ]
  },
  {
    name: 'MainLayout',
    path: '/',
    component: () => import('../layouts/Layout.vue'),
    children: [
      {
        path: '/home',
        name: 'Home',
        component: () => import('../pages/home/Home.vue'),
        meta: {
          rootPage: true
        }
      },
      {
        path: '/settings',
        name: 'Settings',
        component: () => import('../pages/settings/EditSettings.vue')
      },
      {
        path: '/groups/:code/members/:memberId/delete',
        name: 'ConfirmMemberDeletion',
        component: () => import('../pages/settings/ConfirmMemberDeletion.vue'),
        meta: { public: true, back: false }
      },
      {
        path: '/notifications',
        name: 'Notifications',
        component: () => import('../pages/user/Notifications.vue'),
        meta: {
          rootPage: true
        }
      },
      {
        path: '/unsubscribe',
        name: 'Unsubscribe',
        component: () => import('../pages/settings/Unsubscribe.vue'),
        meta: {
          public: true,
          back: false,
          rootPage: true
        }
      },
      {
        path: '/profile',
        name: 'EditProfile',
        component: () => import('../pages/members/EditProfile.vue')
      },
      {
        path: '/set-password',
        name: 'SetPassword',
        component: () => import('../pages/members/SetPassword.vue'),
        meta: {
          public: true,
          back: false
        }
      },
      {
        path: '/groups',
        name: 'GroupList',
        component: () => import('../pages/groups/GroupList.vue'),
        meta: {
          public: true,
          rootPage: true
        }
      },
      {
        path: '/server-stats',
        name: 'ServerStats',
        component: () => import('../pages/home/ServerStats.vue'),
        meta: {
          public: true,
          rootPage: true
        }
      },
      {
        path: '/signup-group',
        name: 'SignupGroup',
        component: () => import('../pages/groups/SignupGroup.vue'),
        meta: {
          public: true
        }
      },
      {
        path: '/groups/new',
        name: 'CreateGroup',
        component: () => import('../pages/groups/CreateGroup.vue'),
      },
      {
        path: '/groups/:code',
        props: true,
        name: 'Group',
        component: () => import('../pages/groups/Group.vue'),
        meta: {
          public: true,
          rootPage: true
        }
      },
      {
        path: '/groups/:code/signup',
        props: true,
        name: 'Signup',
        component: () => import('../pages/members/Signup.vue'),
        meta: {
          public: true
        }
      },
      {
        path: '/groups/:code/signup-member',
        props: true,
        name: 'SignupMember',
        component: () => import('../pages/members/SignupMember.vue')
      },
      {
        path: '/groups/:code/offers',
        props: true,
        name: 'OfferList',
        component: () => import('../pages/offers/OfferList.vue'),
        meta: {
          rootPage: true
        }
      },
      {
        path: '/groups/:code/needs',
        props: true,
        name: 'NeedList',
        component: () => import('../pages/needs/NeedList.vue'),
        meta: {
          rootPage: true
        }
      },
      {
        path: '/groups/:code/members',
        props: true,
        name: 'MemberList',
        component: () => import('../pages/members/MemberList.vue'),
      },
      {
        path: '/groups/:code/members/:memberCode',
        props: true,
        name: 'Member',
        component: () => import('../pages/members/Member.vue')
      },
      {
        path: '/groups/:code/members/:memberCode/offers',
        props: route => ({ ...route.params, page: 'offers' }),
        name: 'MemberOffers',
        component: () => import('../pages/members/MemberActivity.vue')
      },
      {
        path: '/groups/:code/members/:memberCode/needs',
        props: route => ({ ...route.params, page: 'needs' }),
        name: 'MemberNeeds',
        component: () => import('../pages/members/MemberActivity.vue')
      },
      {
        path: '/groups/:code/members/:memberCode/transfers',
        props: route => ({ ...route.params, page: 'transfers' }),
        name: 'MemberTransfers',
        component: () => import('../pages/members/MemberActivity.vue')
      },
      {
        path: '/groups/:code/members/:memberCode/transactions',
        props: true,
        name: 'TransactionList',
        component: () => import('../pages/transactions/Transactions.vue'),
        meta: {
          rootPage: true
        }
      },
      {
        path: '/groups/:code/members/:memberCode/transactions/send',
        props: route => ({code: route.params.code, direction: "send"}),
        name: 'CreateTransactionSend',
        meta: { pageRoot: true },
        component: () => import('../pages/transactions/CreateTransaction.vue'),
        children: [
          {
            path: '',
            props: route => ({direction: 'send', ...route.params}),
            name: 'CreateTransactionSendSingle',
            component: () => import('../pages/transactions/CreateTransactionSingle.vue'),
          },
          {
            path: 'qr',
            props: route => ({...route.params, qr: route.query.qr}),
            name: 'CreateTransactionSendQR',
            component: () => import('../pages/transactions/CreateTransactionSendQR.vue'),
          },
          {
            path: 'multiple',
            props: route => ({direction: 'send', ...route.params}),
            name: 'CreateTransactionSendMultiple',
            component: () => import('../pages/transactions/CreateTransactionMultiple.vue'),
          },          
        ]
      },
      {
        path: '/groups/:code/members/:memberCode/transactions/receive',
        props: route => ({code: route.params.code, direction: "receive"}),
        name: 'CreateTransactionReceive',
        meta: { pageRoot: true },
        component: () => import('../pages/transactions/CreateTransaction.vue'),
        children: [
          {
            path: '',
            props: route => ({direction: 'receive', ...route.params}),
            name: 'CreateTransactionReceiveSingle',
            component: () => import('../pages/transactions/CreateTransactionSingle.vue'),
          },
          {
            path: 'qr',
            props: route => ({direction: 'receive', ...route.params}),
            name: 'CreateTransactionReceiveQR',
            component: () => import('../pages/transactions/CreateTransactionReceiveQR.vue'),
          },
          {
            path: 'nfc',
            props: route => ({direction: 'receive', ...route.params}),
            name: 'CreateTransactionReceiveNFC',
            component: () => import('../pages/transactions/CreateTransactionReceiveNFC.vue')
          },
          {
            path: 'multiple',
            props: route => ({direction: 'receive', ...route.params}),
            name: 'CreateTransactionReceiveMultiple',
            component: () => import('../pages/transactions/CreateTransactionMultiple.vue'),
          },   
        ]
      },
      {
        path: '/groups/:code/members/:memberCode/transactions/transfer',
        props: route => ({code: route.params.code, direction: "transfer"}),
        name: 'CreateTransactionTransfer',
        meta: { pageRoot: true },
        component: () => import('../pages/transactions/CreateTransaction.vue'),
        children: [
          {
            path: '',
            props: route => ({direction: 'transfer', ...route.params}),
            name: 'CreateTransactionTransferSingle',
            component: () => import('../pages/transactions/CreateTransactionSingle.vue'),
          },
          {
            path: 'qr',
            props: route => ({direction: 'transfer', ...route.params}),
            name: 'CreateTransactionTransferQR',
            component: () => import('../pages/transactions/CreateTransactionReceiveQR.vue'),
          },
          {
            path: 'nfc',
            props: route => ({direction: 'transfer', ...route.params}),
            name: 'CreateTransactionTransferNFC',
            component: () => import('../pages/transactions/CreateTransactionReceiveNFC.vue')
          },
          {
            path: 'multiple',
            props: route => ({direction: 'transfer', ...route.params}),
            name: 'CreateTransactionTransferMultiple',
            component: () => import('../pages/transactions/CreateTransactionMultiple.vue'),
          },   
        ]
      },
      {
        path: '/groups/:code/offers/new',
        props: true,
        name: 'CreateOffer',
        component: () => import('../pages/offers/CreateOffer.vue')
      },
      {
        path: '/groups/:code/offers/:offerCode',
        props: true,
        name: 'Offer',
        component: () => import('../pages/offers/Offer.vue')
      },
      {
        path: '/groups/:code/offers/:offerCode/preview',
        props: true,
        name: 'PreviewOffer',
        component: () => import("../pages/offers/PreviewOffer.vue"),
        meta: {
          // do not allow to go back to this page
          back: false
        }
      },
      {
        path: '/groups/:code/offers/:offerCode/edit',
        props: true,
        name: 'EditOffer',
        component: () => import("../pages/offers/EditOffer.vue")
      },
      {
        path: '/groups/:code/needs/new',
        props: true,
        name: 'CreateNeed',
        component: () => import('../pages/needs/CreateNeed.vue')
      },
      {
        path: '/groups/:code/needs/:needCode',
        props: true,
        name: 'Need',
        component: () => import("../pages/needs/Need.vue")
      },
      {
        path: '/groups/:code/needs/:needCode/preview',
        props: true,
        name: 'PreviewNeed',
        component: () => import("../pages/needs/PreviewNeed.vue"),
        meta: {
          // do not allow to go back to this page
          back: false
        }
      },
      {
        path: '/groups/:code/needs/:needCode/edit',
        props: true,
        name: 'EditNeed',
        component: () => import("../pages/needs/EditNeed.vue")
      },
      {
        path: '/groups/:code/transactions/:transferCode',
        props: true,
        name: 'Transaction',
        component: () => import("../pages/transactions/Transaction.vue")
      },
      {
        path: '/groups/:code/stats',
        props: true,
        name: 'Stats',
        component: () => import('../pages/groups/Stats.vue'),
      },
      ...adminRoutes,
      ...topupRoutes,
      {
        path: '/:pathMatch(.*)*',
        name: 'NotFound',
        component: () => import('../pages/Error404.vue')
      },
    ]
  },
  {
    path: '/pay',
    component: () => import('../pages/transactions/Pay.vue'),
    name: 'Pay',
    meta: {
      back: false
    }
  },
  {
    path: '/nfc',
    component: () => import('../pages/transactions/Nfc.vue'),
    name: 'Nfc',
    meta: {
      back: false
    }
  },
];

export default routes;

declare module 'vue-router' {
  interface RouteMeta {
    /** Mark a named route to keep its page mounted across child routes. */
    pageRoot?: boolean
    /**
     * If true, the route is public and does not require authentication.
     */
    public?: boolean;
    /**
     * If true, the next route does not allow going back to this route using the up app button.
     */
    back?: boolean;
    /**
     * Restrict the route to administrators of the requested group or to superadmins.
     */
    requiresAdmin?: 'group' | 'superadmin';
  }
}
