import BoardingPass from "./BoardingPass";
import ClientsBoard from "./ClientsBoard";
import DestinationBoard from "./DestinationBoard";
import FlightServices from "./FlightServices";
import ProofBand from "./ProofBand";
import TrailsBand from "./TrailsBand";
import WindowStage from "./WindowStage";

export default function Home() {
  return (
    <div className="bg-public-paper">
      <WindowStage />
      <FlightServices />
      <DestinationBoard />
      <TrailsBand />
      <ClientsBoard />
      <ProofBand />
      <BoardingPass />
    </div>
  );
}
