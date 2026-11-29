/* Adapted import path from LEM Poker Lite Macro R3 3.0.0-r3 (Apache-2.0). */
/* eslint-disable @typescript-eslint/no-non-null-assertion -- retained from the licensed, tested R3 implementation. */
import {solveMinimax} from './minimax';

export interface PlanColumn {
  immediate: number[];
  grid: number[][][]; // [future case][future action][behavior hypothesis]
  branches: {likelihood:number[]; futureMoves:number[]}[];
}
const argmin=(xs:number[])=>xs.reduce((j,x,i)=>x<xs[j]!-1e-12?i:j,0);

// All entries come from the public-history posterior and the learner's own decision view.
export function decisionGame(columns:Map<number,PlanColumn>, weights:number[], random01:number){
  const models=weights.flatMap((x,i)=>x>=.15*Math.max(...weights)?[i]:[]);
  const actions=[...columns.keys()];
  const loss=models.map(m=>{
    const clairvoyant:number[]=[], achieved:number[]=[];
    for(const column of columns.values()){
      const {immediate,grid,branches}=column;
      const oracle=grid.reduce((sum,g)=>sum+Math.max(...g.map(payoff=>payoff[m]!)),0)/grid.length;
      const attainable=branches.reduce((ev,b)=>{
        const future=grid.reduce((sum,g,k)=>sum+g[b.futureMoves[k]!]![m]!,0)/grid.length;
        return ev+b.likelihood[m]!*future;
      },0);
      clairvoyant.push(immediate[m]!+4*oracle);
      achieved.push(immediate[m]!+4*attainable);
    }
    const benchmark=Math.max(...clairvoyant);
    return achieved.map(v=>{
      if(v>benchmark+1e-8)throw new Error('Ex ante payoff exceeds common oracle');
      return Math.max(0,benchmark-v);
    });
  });
  const risk=actions.map((_,j)=>Math.max(...loss.map(row=>row[j]!)));
  const mean=actions.map((_,j)=>loss.reduce((v,row,r)=>v+weights[models[r]!]!*row[j]!,0));
  const pure=argmin(risk), bayes=argmin(mean);
  const {strategy,adversary,upper,lower,gap}=solveMinimax(loss);
  if(gap>1e-7||lower>upper+1e-7)throw new Error('Invalid saddle certificate');
  let index=strategy.length-1,cumulative=0;
  for(let j=0;j<strategy.length;j++){cumulative+=strategy[j]!;if(random01<cumulative){index=j;break;}}
  return {models,actions,loss,strategy,adversary,upper,lower,gap,pureRisk:risk[pure]!,bayesRisk:risk[bayes]!,
    pure:actions[pure]!,bayes:actions[bayes]!,r3:actions[index]!};
}
