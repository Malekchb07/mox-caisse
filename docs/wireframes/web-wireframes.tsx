import React from 'react';

export default function WebWireframeDemo() {
  return (
    <div className="caisse-wireframe-shell">
      <style>{`
        .caisse-wireframe-shell {
          min-height: 100vh;
          display: flex;
          align-items: center;
          justify-content: center;
          background: #e8e1e4;
          font-family: 'Segoe UI', Inter, sans-serif;
        }

        .caisse-window {
          width: min(1365px, calc(100vw - 64px));
          height: min(1024px, calc(100vh - 64px));
          background: #f3f2f1;
          border-radius: 26px;
          box-shadow: 0 18px 42px rgba(91, 58, 80, 0.18);
          overflow: hidden;
          border: 1px solid rgba(116, 86, 96, 0.12);
        }

        .caisse-window-header {
          height: 42px;
          background: linear-gradient(90deg, #d9bfd4 0%, #d9bfd4 18%, #f3f2f1 18%, #f3f2f1 100%);
          display: flex;
          align-items: center;
          padding-left: 20px;
          border-bottom: 1px solid rgba(103, 74, 88, 0.08);
        }

        .traffic-lights {
          display: flex;
          gap: 10px;
          padding-left: 6px;
        }

        .traffic-light {
          width: 12px;
          height: 12px;
          border-radius: 50%;
          box-shadow: inset 0 1px 0 rgba(255,255,255,0.5), 0 0 0 1px rgba(0,0,0,0.08);
        }

        .traffic-light.red { background: #f05b52; }
        .traffic-light.yellow { background: #f4c14d; }
        .traffic-light.green { background: #5bc15b; }

        .caisse-window-body {
          display: flex;
          height: calc(100% - 42px);
        }

        .caisse-sidebar {
          width: 35%;
          min-width: 380px;
          background: #e8d0e0;
          border-right: 1px solid rgba(117, 92, 102, 0.1);
          padding: 38px 26px 0 30px;
        }

        .server-card {
          width: min(100%, 400px);
          background: rgba(255, 255, 255, 0.3);
          border-radius: 16px;
          padding: 20px 18px 22px 18px;
          display: flex;
          align-items: center;
          box-shadow: inset 0 1px 0 rgba(255,255,255,0.15);
        }

        .server-card-icon {
          width: 28px;
          height: 28px;
          border-radius: 10px;
          display: grid;
          place-items: center;
          position: relative;
          background: rgba(241, 115, 115, 0.15);
          margin-right: 14px;
          flex-shrink: 0;
          box-shadow: inset 0 0 0 1px rgba(190, 87, 87, 0.18);
        }

        .server-card-icon::before {
          content: '×';
          position: absolute;
          color: #df4d48;
          font-size: 28px;
          font-weight: 700;
          line-height: 1;
          transform: translateY(-1px);
        }

        .server-card-copy {
          color: #1d1d1d;
          font-weight: 600;
          letter-spacing: -0.02em;
        }

        .server-card-name {
          font-size: 24px;
          line-height: 1.15;
          margin: 0 0 6px;
        }

        .server-card-port {
          font-size: 18px;
          color: rgba(30, 30, 30, 0.78);
          margin: 0;
        }

        .caisse-main {
          flex: 1;
          background: #f6f4f5;
          padding: 32px 34px 24px 52px;
        }

        .main-top {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          margin-top: 8px;
          margin-bottom: 54px;
        }

        .title-block {
          display: flex;
          flex-direction: column;
          gap: 10px;
          margin-top: 4px;
        }

        .title-block h1 {
          margin: 0;
          font-size: clamp(36px, 3vw, 58px);
          letter-spacing: -0.05em;
          line-height: 0.95;
          color: #1d1d1d;
          font-weight: 700;
        }

        .status-row {
          display: flex;
          align-items: center;
          font-size: 23px;
          line-height: 1.2;
          color: #1d1d1d;
          font-weight: 500;
          gap: 14px;
        }

        .status-icon {
          width: 26px;
          height: 26px;
          border-radius: 50%;
          background: rgba(235, 88, 74, 0.12);
          display: inline-flex;
          align-items: center;
          justify-content: center;
          color: #dc4b40;
          font-size: 24px;
          font-weight: 800;
          line-height: 1;
          transform: translateY(-1px);
          box-shadow: inset 0 0 0 1px rgba(207, 94, 88, 0.18);
        }

        .elephant-wrap {
          width: 260px;
          height: 170px;
          display: flex;
          align-items: flex-end;
          justify-content: center;
          position: relative;
        }

        .elephant {
          position: relative;
          width: 200px;
          height: 150px;
          transform: translateY(-4px);
        }

        .elephant-body {
          position: absolute;
          left: 28px;
          bottom: 18px;
          width: 146px;
          height: 92px;
          background: linear-gradient(135deg, #1ab0d9 0%, #0a8bbc 22%, #0d6a9e 54%, #194a77 100%);
          border-radius: 46% 54% 46% 54% / 52% 45% 55% 48%;
          box-shadow: inset -10px -18px 22px rgba(11, 53, 81, 0.38), inset 10px 10px 18px rgba(136, 233, 255, 0.24);
        }

        .elephant-head {
          position: absolute;
          right: 0;
          bottom: 30px;
          width: 104px;
          height: 78px;
          background: linear-gradient(135deg, #29b9df 0%, #0f9cc4 30%, #0a7db2 60%, #24506c 100%);
          border-radius: 48% 52% 58% 42% / 52% 46% 54% 48%;
          box-shadow: inset -14px -18px 18px rgba(10, 47, 79, 0.26), inset 10px 10px 18px rgba(137, 226, 255, 0.22);
        }

        .elephant-head::before {
          content: '';
          position: absolute;
          left: 12px;
          top: 16px;
          width: 18px;
          height: 18px;
          border-radius: 50%;
          background: rgba(255,255,255,0.18);
          box-shadow: 42px 12px 0 rgba(255,255,255,0.13), 21px 42px 0 rgba(255,255,255,0.09);
        }

        .elephant-ear {
          position: absolute;
          width: 54px;
          height: 54px;
          background: linear-gradient(135deg, #1db6db 0%, #0f8ec0 60%, #126d9c 100%);
          border-radius: 50% 50% 50% 50%;
          box-shadow: inset -8px -10px 12px rgba(11, 99, 150, 0.35);
        }

        .elephant-ear.left {
          left: 18px;
          top: 4px;
          transform: rotate(-16deg);
        }

        .elephant-ear.right {
          right: 18px;
          top: 10px;
          transform: rotate(12deg);
        }

        .elephant-trunk {
          position: absolute;
          right: 18px;
          bottom: 16px;
          width: 62px;
          height: 76px;
          background: linear-gradient(135deg, #36c4e5 0%, #0d8fbd 45%, #0b7298 100%);
          border-radius: 36px 36px 42px 42px / 54% 46% 54% 46%;
          transform: rotate(10deg);
          box-shadow: inset -8px -12px 18px rgba(12, 64, 94, 0.28);
        }

        .elephant-trunk::before {
          content: '';
          position: absolute;
          left: 18px;
          top: -8px;
          width: 22px;
          height: 18px;
          border-radius: 50%;
          background: rgba(255,255,255,0.18);
        }

        .controls-row {
          display: flex;
          align-items: center;
          gap: 14px;
          padding-right: 10px;
        }

        .action-btn {
          appearance: none;
          border: 1px solid rgba(113, 113, 113, 0.18);
          background: rgba(235, 233, 233, 0.95);
          color: #3a3a3a;
          border-radius: 12px;
          font-size: 18px;
          line-height: 1;
          padding: 16px 18px;
          height: 52px;
          min-width: 140px;
          box-shadow: 0 1px 0 rgba(255,255,255,0.8) inset, 0 1px 0 rgba(0,0,0,0.04);
          display: inline-flex;
          align-items: center;
          justify-content: center;
          font-weight: 600;
        }

        .action-btn.mini {
          width: 52px;
          min-width: 52px;
          padding: 0;
          font-size: 28px;
          font-weight: 700;
        }

        .action-btn.light {
          background: rgba(233, 233, 233, 0.8);
        }

        .action-btn.primary {
          background: rgba(234, 234, 234, 0.9);
        }

        .controls-spacer {
          flex: 1;
        }

        @media (max-width: 980px) {
          .caisse-window {
            width: calc(100vw - 24px);
            height: calc(100vh - 24px);
          }

          .caisse-window-body {
            flex-direction: column;
          }

          .caisse-sidebar {
            width: 100%;
            min-width: 0;
            border-right: none;
            border-bottom: 1px solid rgba(117, 92, 102, 0.1);
            padding-bottom: 18px;
          }

          .main-top {
            flex-direction: column;
            gap: 18px;
          }

          .controls-row {
            flex-wrap: wrap;
          }
        }
      `}</style>

      <div className="caisse-window">
        <div className="caisse-window-header">
          <div className="traffic-lights" aria-hidden="true">
            <span className="traffic-light red" />
            <span className="traffic-light yellow" />
            <span className="traffic-light green" />
          </div>
        </div>

        <div className="caisse-window-body">
          <aside className="caisse-sidebar">
            <div className="server-card" aria-label="server status card">
              <div className="server-card-icon" aria-hidden="true" />
              <div className="server-card-copy">
                <p className="server-card-name">Caisse</p>
                <p className="server-card-port">Port 5433 — v16</p>
              </div>
            </div>
          </aside>

          <main className="caisse-main">
            <div className="main-top">
              <div className="title-block">
                <h1>Caisse</h1>
                <div className="status-row">
                  <span className="status-icon" aria-hidden="true">
                    ×
                  </span>
                  <span>Not running</span>
                </div>
              </div>

              <div className="elephant-wrap" aria-hidden="true">
                <div className="elephant">
                  <span className="elephant-ear left" />
                  <span className="elephant-ear right" />
                  <span className="elephant-body" />
                  <span className="elephant-head" />
                  <span className="elephant-trunk" />
                </div>
              </div>
            </div>

            <div className="controls-row">
              <button type="button" className="action-btn light">
                Server Settings...
              </button>
              <button type="button" className="action-btn light">
                Connect...
              </button>
              <button type="button" className="action-btn mini light" aria-label="help">
                ?
              </button>

              <div className="controls-spacer" />

              <button type="button" className="action-btn light">
                Stop
              </button>
              <button type="button" className="action-btn primary">
                Start
              </button>
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}
