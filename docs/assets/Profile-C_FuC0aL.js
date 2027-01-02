import{a as e,c as t,o as n}from"./index-V7jRuhl2.js";import{t as r}from"./createLucideIcon-jgVz0ygl.js";import{t as i}from"./building-2-ClhI7eTf.js";import{t as a}from"./calendar-days-BrslkhS2.js";import{t as o}from"./check-DnqJuAGX.js";import{t as s}from"./loader-circle-n8OKQVfx.js";import{t as c}from"./mail-DNxyr6LO.js";import{t as l}from"./pencil-afwXx7QM.js";import{t as u}from"./shield-check-vDB56tEz.js";import{t as d}from"./users-DgVcxsmj.js";import{t as f}from"./x-BlEI7qRx.js";import{t as p}from"./api-y4bx23r5.js";import{n as m,s as h}from"./AuthContext-Bg8H7L5E.js";var g=r(`at-sign`,[[`circle`,{cx:`12`,cy:`12`,r:`4`,key:`4exip2`}],[`path`,{d:`M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8`,key:`7n84p3`}]]),_=r(`badge-check`,[[`path`,{d:`M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z`,key:`3c2336`}],[`path`,{d:`m9 12 2 2 4-4`,key:`dzmm74`}]]),v=r(`sparkles`,[[`path`,{d:`M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z`,key:`1s2grr`}],[`path`,{d:`M20 2v4`,key:`1rf3ol`}],[`path`,{d:`M22 4h-4`,key:`gwowj6`}],[`circle`,{cx:`4`,cy:`20`,r:`2`,key:`6kqj1y`}]]),y=t(n(),1),b=e();function x({name:e,size:t=34,title:n}){let r=Array.from(String(e||``).trim())[0]?.toLocaleUpperCase();return(0,b.jsx)(`span`,{"aria-label":n||e||`User`,title:n||e||`User`,style:{width:t,height:t,minWidth:t,borderRadius:`50%`,display:`inline-flex`,alignItems:`center`,justifyContent:`center`,background:`var(--accent-blue-soft)`,border:`1px solid var(--accent-blue)`,color:`var(--accent-blue-bright)`,fontSize:Math.max(12,Math.round(t*.44)),fontWeight:700,lineHeight:1,userSelect:`none`},children:r||`?`})}function S(e){return String(e||``).trim().split(/\s+/).slice(0,2).map(e=>e[0]?.toUpperCase()||``).join(``)}function C(e){if(!e)return`—`;let t=new Date(e);return Number.isNaN(t.getTime())?`—`:t.toLocaleDateString(`en-IN`,{day:`numeric`,month:`short`,year:`numeric`})}function w(){let{user:e,updateUser:t}=m(),[n,r]=(0,y.useState)(!1),[w,T]=(0,y.useState)(!1),[E,D]=(0,y.useState)(``),[O,k]=(0,y.useState)(``),[A,j]=(0,y.useState)(e?.name||``),[M,N]=(0,y.useState)(e?.organization||``),[P,F]=(0,y.useState)(null),I=!!e?.isVerified,L=e?.creatorType===`ORGANIZATION`&&e?.role!==`ADMIN`,R=P?.name||(e?.organization&&e.organization!==`Unspecified`?e.organization:``),z=e?.role===`ADMIN`?`Super Admin`:L?`Organization Admin`:`Participant`,B=(0,y.useMemo)(()=>S(e?.name),[e?.name]);return(0,y.useEffect)(()=>{j(e?.name||``),N(e?.organization||``)},[e?.name,e?.organization]),(0,y.useEffect)(()=>{if(!L){F(null);return}p.get(`/weekly-assessments/organization/profile`).then(({data:e})=>{F(e.organization||null),e.organization?.name&&N(e.organization.name)}).catch(e=>{if(e.response?.status===404){F(null);return}D(e.message||`Could not load your profile.`)})},[L]),(0,b.jsxs)(`main`,{className:`profile-page`,children:[(0,b.jsx)(`style`,{children:`
        .profile-page {
          width: 100%;
          min-height: calc(100vh - 64px);
          padding: 28px var(--page-gutter, 24px) 56px;
          display: flex;
          justify-content: center;
          color: var(--text-primary);
          box-sizing: border-box;
          font-family: var(--font-ui);
        }

        .profile-shell {
          width: min(100%, 860px);
          display: grid;
          gap: 20px;
        }

        /* Hero banner */
        .profile-hero {
          position: relative;
          overflow: hidden;
          border: 1px solid rgba(56, 189, 248, 0.28);
          border-radius: 22px;
          background:
            radial-gradient(120% 140% at 100% 0%, rgba(56, 189, 248, 0.22), transparent 55%),
            radial-gradient(90% 120% at 0% 100%, rgba(168, 85, 247, 0.18), transparent 60%),
            linear-gradient(160deg, rgba(15, 30, 58, 0.75), var(--bg-elevated));
          box-shadow: 0 22px 48px rgba(0, 0, 0, 0.38);
        }

        .profile-hero::before {
          content: "";
          position: absolute;
          inset: 0 0 auto 0;
          height: 2px;
          background: linear-gradient(90deg, transparent, #38bdf8, #a855f7, transparent);
          opacity: 0.85;
        }

        .profile-hero-inner {
          position: relative;
          display: flex;
          align-items: center;
          gap: 22px;
          padding: 30px 30px 26px;
          flex-wrap: wrap;
        }

        .profile-avatar-wrap {
          position: relative;
          flex: 0 0 auto;
          display: grid;
          place-items: center;
          width: 92px;
          height: 92px;
          border-radius: 50%;
          background: linear-gradient(140deg, rgba(56, 189, 248, 0.25), rgba(168, 85, 247, 0.22));
          border: 1px solid rgba(56, 189, 248, 0.45);
          box-shadow: 0 10px 26px rgba(0, 0, 0, 0.35), inset 0 0 0 4px rgba(10, 16, 30, 0.5);
        }

        .profile-avatar-wrap .profile-avatar {
          display: grid;
          place-items: center;
        }

        .profile-avatar-fallback {
          font-size: 30px;
          font-weight: 800;
          letter-spacing: 0.02em;
          color: #e2f2ff;
          text-shadow: 0 2px 10px rgba(0, 0, 0, 0.4);
        }

        .profile-verified-badge {
          position: absolute;
          right: -2px;
          bottom: -2px;
          display: grid;
          place-items: center;
          width: 30px;
          height: 30px;
          border-radius: 50%;
          background: var(--bg-main);
          border: 2px solid var(--color-success);
          color: var(--color-success);
        }

        .profile-identity {
          flex: 1 1 260px;
          min-width: 0;
        }

        .profile-name {
          margin: 0;
          font-size: 26px;
          line-height: 1.2;
          font-weight: 800;
          letter-spacing: -0.02em;
          overflow-wrap: anywhere;
        }

        .profile-email {
          margin: 6px 0 0;
          display: inline-flex;
          align-items: center;
          gap: 6px;
          color: var(--text-muted);
          font-size: 13px;
          overflow-wrap: anywhere;
        }

        .profile-chips {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          margin-top: 12px;
        }

        .profile-chip {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 5px 12px;
          border-radius: 999px;
          font-size: 11.5px;
          font-weight: 700;
          letter-spacing: 0.02em;
          border: 1px solid rgba(56, 189, 248, 0.32);
          background: rgba(56, 189, 248, 0.1);
          color: #cfe9ff;
        }

        .profile-chip-verified {
          border-color: rgba(34, 197, 94, 0.35);
          background: rgba(34, 197, 94, 0.1);
          color: var(--color-success);
        }

        .profile-chip-role {
          border-color: rgba(168, 85, 247, 0.35);
          background: rgba(168, 85, 247, 0.12);
          color: #e4d0ff;
        }

        .profile-hero-actions {
          flex: 0 0 auto;
          display: flex;
          gap: 9px;
        }

        /* Content card */
        .profile-card {
          border: 1px solid var(--border-color);
          border-radius: 18px;
          background: var(--bg-elevated);
          box-shadow: 0 12px 30px rgba(0, 0, 0, 0.22);
          overflow: hidden;
        }

        .profile-card-head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          padding: 18px 24px;
          border-bottom: 1px solid var(--border-color);
        }

        .profile-card-title {
          display: inline-flex;
          align-items: center;
          gap: 9px;
          margin: 0;
          font-size: 15px;
          font-weight: 700;
        }

        .profile-card-title svg {
          color: var(--accent-blue-bright, #38bdf8);
        }

        .profile-card-body {
          padding: 22px 24px 26px;
        }

        .profile-details {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 14px;
          margin: 0;
        }

        .profile-detail {
          min-width: 0;
          padding: 16px;
          border: 1px solid var(--border-color);
          border-radius: 14px;
          background: linear-gradient(180deg, rgba(255, 255, 255, 0.03), rgba(255, 255, 255, 0.01));
          transition: border-color 0.2s ease, transform 0.2s ease;
        }

        .profile-detail:hover {
          border-color: rgba(56, 189, 248, 0.4);
          transform: translateY(-2px);
        }

        .profile-detail-icon {
          display: grid;
          place-items: center;
          width: 34px;
          height: 34px;
          margin-bottom: 12px;
          border-radius: 10px;
          background: rgba(56, 189, 248, 0.12);
          color: var(--accent-blue-bright, #38bdf8);
        }

        .profile-detail dt {
          margin: 0 0 6px;
          color: var(--text-muted);
          font-size: 10.5px;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.08em;
        }

        .profile-detail dd {
          margin: 0;
          color: var(--text-primary);
          font-size: 13.5px;
          line-height: 1.45;
          font-weight: 600;
          overflow-wrap: anywhere;
        }

        .profile-edit-form {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 16px;
          margin-top: 22px;
          padding-top: 22px;
          border-top: 1px solid var(--border-color);
        }

        .profile-edit-field {
          display: grid;
          gap: 8px;
          color: var(--text-secondary);
          font-size: 11px;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.06em;
        }

        .profile-edit-field input {
          width: 100%;
          min-height: 44px;
          padding: 10px 13px;
          border: 1px solid var(--border-color);
          border-radius: 10px;
          background: var(--bg-main);
          color: var(--text-primary);
          font: 14px var(--font-ui);
          text-transform: none;
          letter-spacing: normal;
          transition: border-color 0.15s ease, box-shadow 0.15s ease;
        }

        .profile-edit-field input:focus {
          outline: none;
          border-color: var(--accent-blue-bright, #38bdf8);
          box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.18);
        }

        .profile-edit-actions {
          display: flex;
          justify-content: flex-end;
          gap: 10px;
          margin-top: 20px;
        }

        .profile-edit-actions-left {
          justify-content: flex-start;
        }

        .profile-feedback {
          margin: 16px 0 0;
          padding: 10px 14px;
          border-radius: 10px;
          font-size: 13px;
          font-weight: 500;
          display: flex;
          align-items: center;
          gap: 8px;
        }

        .profile-feedback.error {
          color: var(--color-danger);
          background: rgba(218, 54, 51, 0.1);
          border: 1px solid rgba(218, 54, 51, 0.3);
        }

        .profile-feedback.success {
          color: var(--color-success);
          background: rgba(34, 197, 94, 0.1);
          border: 1px solid rgba(34, 197, 94, 0.3);
        }

        .profile-footer {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 14px;
          margin-top: 24px;
          padding-top: 18px;
          border-top: 1px solid var(--border-color);
          flex-wrap: wrap;
        }

        .profile-footer-text {
          margin: 0;
          color: var(--text-muted);
          font-size: 12px;
          line-height: 1.55;
          max-width: 440px;
        }

        .profile-footer-mark {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          color: var(--text-muted);
          font-size: 11px;
          font-weight: 700;
          letter-spacing: 0.1em;
          opacity: 0.85;
        }

        .profile-saving-icon {
          animation: profile-spin 1s linear infinite;
        }

        @keyframes profile-spin {
          to { transform: rotate(360deg); }
        }

        @media (max-width: 760px) {
          .profile-hero-inner {
            padding: 24px 20px 22px;
            gap: 18px;
          }
          .profile-card-head,
          .profile-card-body {
            padding-left: 18px;
            padding-right: 18px;
          }
          .profile-details {
            grid-template-columns: 1fr;
          }
          .profile-edit-form {
            grid-template-columns: 1fr;
          }
          .profile-hero-actions {
            width: 100%;
          }
          .profile-hero-actions .btn-secondary {
            flex: 1;
            justify-content: center;
          }
        }

        @media (max-width: 420px) {
          .profile-name {
            font-size: 21px;
          }
          .profile-avatar-wrap {
            width: 76px;
            height: 76px;
          }
        }
      `}),(0,b.jsxs)(`div`,{className:`profile-shell`,children:[(0,b.jsx)(`section`,{className:`profile-hero`,children:(0,b.jsxs)(`div`,{className:`profile-hero-inner`,children:[(0,b.jsxs)(`div`,{className:`profile-avatar-wrap`,children:[e?.name?(0,b.jsx)(`div`,{className:`profile-avatar`,children:(0,b.jsx)(x,{name:e?.name,size:84})}):(0,b.jsx)(`span`,{className:`profile-avatar-fallback`,children:B||`?`}),I&&(0,b.jsx)(`span`,{className:`profile-verified-badge`,"aria-label":`Verified`,children:(0,b.jsx)(_,{size:17})})]}),(0,b.jsxs)(`div`,{className:`profile-identity`,children:[(0,b.jsx)(`h1`,{className:`profile-name`,children:e?.name||`Your profile`}),(0,b.jsxs)(`p`,{className:`profile-email`,children:[(0,b.jsx)(g,{size:14,"aria-hidden":`true`}),e?.email||`No email available`]}),(0,b.jsxs)(`div`,{className:`profile-chips`,children:[(0,b.jsxs)(`span`,{className:`profile-chip profile-chip-role`,children:[(0,b.jsx)(v,{size:12,"aria-hidden":`true`}),z]}),(0,b.jsxs)(`span`,{className:`profile-chip${I?` profile-chip-verified`:``}`,children:[(0,b.jsx)(u,{size:12,"aria-hidden":`true`}),I?`Verified account`:`Unverified account`]}),R&&(0,b.jsxs)(`span`,{className:`profile-chip`,children:[(0,b.jsx)(i,{size:12,"aria-hidden":`true`}),R]})]})]}),(0,b.jsx)(`div`,{className:`profile-hero-actions`,children:!n&&(0,b.jsxs)(`button`,{className:`btn-primary`,type:`button`,onClick:()=>{D(``),k(``),r(!0)},children:[(0,b.jsx)(l,{size:14}),`Edit profile`]})})]})}),(0,b.jsxs)(`section`,{className:`profile-card`,children:[(0,b.jsxs)(`div`,{className:`profile-card-head`,children:[(0,b.jsxs)(`h2`,{className:`profile-card-title`,children:[(0,b.jsx)(d,{size:16,"aria-hidden":`true`}),`Account details`]}),O&&!n&&(0,b.jsxs)(`span`,{className:`profile-feedback success`,style:{margin:0,padding:`6px 12px`},role:`status`,children:[(0,b.jsx)(o,{size:14}),` `,O]})]}),(0,b.jsxs)(`div`,{className:`profile-card-body`,children:[(0,b.jsxs)(`dl`,{className:`profile-details`,children:[(0,b.jsxs)(`div`,{className:`profile-detail`,children:[(0,b.jsx)(`span`,{className:`profile-detail-icon`,children:(0,b.jsx)(c,{size:16,"aria-hidden":`true`})}),(0,b.jsx)(`dt`,{children:`Email`}),(0,b.jsx)(`dd`,{children:e?.email||`—`})]}),(0,b.jsxs)(`div`,{className:`profile-detail`,children:[(0,b.jsx)(`span`,{className:`profile-detail-icon`,children:(0,b.jsx)(i,{size:16,"aria-hidden":`true`})}),(0,b.jsx)(`dt`,{children:`Organization`}),(0,b.jsx)(`dd`,{children:R||`Not set`})]}),(0,b.jsxs)(`div`,{className:`profile-detail`,children:[(0,b.jsx)(`span`,{className:`profile-detail-icon`,children:(0,b.jsx)(a,{size:16,"aria-hidden":`true`})}),(0,b.jsx)(`dt`,{children:`Member since`}),(0,b.jsx)(`dd`,{children:C(e?.createdAt)})]})]}),n?(0,b.jsxs)(`form`,{className:`profile-edit-form`,onSubmit:async e=>{e.preventDefault(),D(``),k(``);let n=A.trim(),i=M.trim();if(!n||n.length>100){D(`Enter a name between 1 and 100 characters.`);return}if(L&&!i){D(`Enter your organization name.`);return}if(i.length>120){D(`Organization must be 120 characters or fewer.`);return}T(!0);try{if(L){let{data:e}=await p.request({method:P?`put`:`post`,url:`/weekly-assessments/organization/profile`,data:{name:i}});F(e.organization)}let e=await h({name:n,organization:i});t(e),k(`Your profile has been updated.`),r(!1)}catch(e){D(e.message||`Failed to update your profile.`)}finally{T(!1)}},children:[(0,b.jsxs)(`label`,{className:`profile-edit-field`,children:[`Full name`,(0,b.jsx)(`input`,{autoComplete:`name`,maxLength:100,required:!0,value:A,onChange:e=>j(e.target.value)})]}),(0,b.jsxs)(`label`,{className:`profile-edit-field`,children:[`Organization (optional)`,(0,b.jsx)(`input`,{autoComplete:`organization`,maxLength:120,value:M,onChange:e=>N(e.target.value)})]}),E&&(0,b.jsx)(`p`,{className:`profile-feedback error`,role:`alert`,style:{gridColumn:`1 / -1`},children:E}),(0,b.jsxs)(`div`,{className:`profile-edit-actions`,style:{gridColumn:`1 / -1`},children:[(0,b.jsxs)(`button`,{className:`btn-secondary`,type:`button`,onClick:()=>{j(e?.name||``),N(e?.organization||``),D(``),k(``),r(!1)},disabled:w,children:[(0,b.jsx)(f,{size:14}),`Cancel`]}),(0,b.jsxs)(`button`,{className:`btn-primary`,type:`submit`,disabled:w,children:[w?(0,b.jsx)(s,{size:14,className:`profile-saving-icon`}):(0,b.jsx)(o,{size:14}),w?`Saving...`:`Save changes`]})]})]}):(0,b.jsxs)(b.Fragment,{children:[E&&(0,b.jsx)(`p`,{className:`profile-feedback error`,role:`alert`,children:E}),(0,b.jsxs)(`div`,{className:`profile-footer`,children:[(0,b.jsx)(`p`,{className:`profile-footer-text`,children:`Your account information is displayed here based on your current account details.`}),(0,b.jsxs)(`span`,{className:`profile-footer-mark`,children:[(0,b.jsx)(u,{size:13}),` COGNICLASH ACCOUNT`]})]})]})]})]})]})]})}export{w as default};