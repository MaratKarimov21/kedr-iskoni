import { SceneRoot } from './scene';
import { HudRoot } from './ui';

export default function App() {
  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#0B1014] text-[#F2ECE1] print:h-auto print:overflow-visible print:bg-white print:text-black">
      <SceneRoot />
      <HudRoot />
    </main>
  );
}
