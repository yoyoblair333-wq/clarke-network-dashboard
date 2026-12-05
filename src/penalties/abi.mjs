// Written by scripts/extract-penalty-abis.mjs from genlayerlabs/genlayer-networks at f1f0c92ab7503eb127c1b55d8e300359a08a9242. Do not edit by hand.
// Event fragments of the penalty, ban, quarantine, slash and tribunal events of Bradbury (bradbury-phase-3) and Clarke,
// grouped by emitting contract, with the addresses of each group. sha256 of each source artifact is in source.files.
export default {
 "source": {
  "repo": "genlayerlabs/genlayer-networks",
  "commit": "f1f0c92ab7503eb127c1b55d8e300359a08a9242",
  "files": {
   "bradbury-phase-3/abi/transactions/TribunalAppeal.sol/TribunalAppeal.json": "41528b6065c361b39aa3a68416c6dc07434d335f9051124671c9f07bc5991d48",
   "bradbury-phase-3/abi/ConsensusMainWithFees.sol/ConsensusMainWithFees.json": "67c19876db76de5ae7b23e51b1343f623a3a99904156101386117e25baf02bc9",
   "bradbury-phase-3/abi/phases/RevealingPhase.sol/RevealingPhase.json": "b362c81441d7ed9a9c81b1cc2c89485b382f2207b292857a64fd56ee2afefea2",
   "bradbury-phase-3/abi/phases/FinalizationPhase.sol/FinalizationPhase.json": "f14daf6dd0f29791454813f26607320dc582dd81eadaa8944d1dd0595b7fcf2d",
   "bradbury-phase-3/abi/phases/IdlenessPhase.sol/IdlenessPhase.json": "d8fd5e606df403b2557ba69273bd25d7e4014b91235a9b83c11a6fead18183ba",
   "bradbury-phase-3/abi/phases/IdlenessCrank.sol/IdlenessCrank.json": "1a598d9242c8dc703e6f938f1abee224404f9c1d1e711b90f054b69a6b980643",
   "bradbury-phase-3/abi/transactions/Idleness.sol/Idleness.json": "46d5b43eb51bdb41c0e60f83ba857c839f7d37d96fdfb4ece3538ba7f52308e4",
   "bradbury-phase-3/abi/Slash.sol/Slash.json": "c811d9f4c99139b10527b0cb4124fbb1471fc00d1fe600b3fd42507d5afb7748",
   "bradbury-phase-3/abi/interfaces/IGenLayerStaking.sol/IGenLayerStaking.json": "14e36e8b753814f382b6244913e8d113e8c77b72e9cd63e291b27c87214bc560",
   "bradbury-phase-3/abi/staking/StakingBan.sol/StakingBan.json": "698bf8b45b628c8786351303e5d0a50376b89733dcf1054566443e9d88883133",
   "bradbury-phase-3/abi/staking/StakingEpoch.sol/StakingEpoch.json": "eef555881ca78378d4539233dde38d2db22b795ae635a0bdc80847def84e0d39",
   "bradbury-phase-3/abi/staking/StakingValidators.sol/StakingValidators.json": "885921b4c14eca30f86dbb27ed41a1e2181385417fb03e5a0b090da6b8c0a28f",
   "bradbury-phase-3/abi/utils/ValidatorPrimeUtils.sol/ValidatorPrimeUtils.json": "1799fd6fe707d2267905c7f713ead879a270b128118b6d14a8d35d2d8f77e6ff",
   "bradbury-phase-3/abi/utils/ValidatorSlashProgress.sol/ValidatorSlashProgress.json": "33e8411d47be135c612a4099666d279209b67e7bc037f439942b0a577b9825f3",
   "bradbury-phase-3/abi/utils/ValidatorSlashSettlement.sol/ValidatorSlashSettlement.json": "f2e3558fb3d5a3708b19f6896bd539793b93cc897283badacb96a35c0458eb58",
   "clarke/abi/transactions/TribunalAppeal.sol/TribunalAppeal.json": "ac5372e66f972c3b17472021fc3a006529df5c311e260fa65c603660c136fc20",
   "clarke/abi/ConsensusMainWithFees.sol/ConsensusMainWithFees.json": "615d7fd77c480f15e137ab7bd95d5ab063248b2c9d20cb8f37d4a4449a8abeba",
   "clarke/abi/phases/RevealingPhase.sol/RevealingPhase.json": "76ec8bd41098cc4717d777f24f6b1af8a5c099bcebd58916e52009f38439f601",
   "clarke/abi/phases/FinalizationPhase.sol/FinalizationPhase.json": "3433be96c9f20e52bf065df32cefd7693411b6253b823a1ca1df345f286fafef",
   "clarke/abi/phases/IdlenessPhase.sol/IdlenessPhase.json": "c9c2a019d639d99d2056c24ab5b83889969388f88af4a975b5956a39d72cc8e9",
   "clarke/abi/phases/IdlenessCrank.sol/IdlenessCrank.json": "1d9ca83f17a0c3fd41149723326fb27bcbcd6b217b2caaed2532f2639b66979c",
   "clarke/abi/transactions/Idleness.sol/Idleness.json": "89bbe45e6860eea447b26abd59af71b60033d460f9ec04d8377ba7a172e13037",
   "clarke/abi/Slash.sol/Slash.json": "e2855240935d02337ee5483766a6062ce6071d1eafa91cd910b427c5271ea349",
   "clarke/abi/interfaces/IGenLayerStaking.sol/IGenLayerStaking.json": "6e77d787efb6827de9977d88a9e30ebb69f0110d940d013195b5516b147ae3dd",
   "clarke/abi/staking/StakingBan.sol/StakingBan.json": "44e21f79945019628d639d715cb03a11af25e707a132ded3329dfff1b5e54699",
   "clarke/abi/staking/StakingEpoch.sol/StakingEpoch.json": "8abb376fe087e7e2c82ea831593f115294acbb298e4aa76fd67c6ae66a84a2c2",
   "clarke/abi/staking/StakingValidators.sol/StakingValidators.json": "4cde326064a4f881ee5968e90922719b8221171c6059333de304fc6743a7d061",
   "clarke/abi/utils/ValidatorPrimeUtils.sol/ValidatorPrimeUtils.json": "46f95d27628c4d29e858f090a61b9b5473f1834d63fc85dbbb39904c5e1f2a71",
   "clarke/abi/utils/ValidatorSlashProgress.sol/ValidatorSlashProgress.json": "4c9a00b9fce5da47496080064d713ba926cbc3d6aa31b69bca19969aba0f90f4",
   "clarke/abi/utils/ValidatorSlashSettlement.sol/ValidatorSlashSettlement.json": "d4486840ebf1491796133f74dfe028c67cb65037a8f27a30bfd7ab5854ae5a5b"
  }
 },
 "deployments": {
  "bradbury": {
   "folder": "bradbury-phase-3",
   "network": "genlayerOrbitTestnet",
   "set": "deployment_bradbury_phase_3",
   "addresses": {
    "tribunal": [
     "0xceefd06be321dd07c48b3fcf45f528aac45a12ab"
    ],
    "main": [
     "0x0f4f0e05475723790e4a2ed0598370783c300926"
    ],
    "phases": [
     "0xfc85662f5835b8d0d05c9b40042e25ea5e6d4283",
     "0x9ef8ed3f6e30a9c52da674db4a5925df877a5c84",
     "0x646986a9d9ccebdc7e86acebb49494fa0461438b",
     "0x3b53123346c6a7c901297c38b312e6d0a98748b1"
    ],
    "idleness": [
     "0xb33ddcdf61bd941293e82e09e68bc91bf638cd02"
    ],
    "slash": [
     "0x3927c3a6ced5de740f02f29c59eb9c253c735b6d"
    ],
    "staking": [
     "0xce16862eaf10b97a0619bebb662991fb4a52e346",
     "0xc62b57ed2115e1d2170db08d26ea98d4ca051fbd"
    ]
   }
  },
  "clarke": {
   "folder": "clarke",
   "network": "genlayerOrbitTestnet",
   "set": "deployment_clarke",
   "addresses": {
    "tribunal": [
     "0x0f19e641157b647ccad30e7c3fbd49863b84660d"
    ],
    "main": [
     "0xa44222e0bedab12329557499ae6e555b1c9d02ee"
    ],
    "phases": [
     "0x5740774e6e07b8c7ad634ad8b7fe8344a83a7af4",
     "0x026798dacb2bf4cd8795fa843096c9feff3146b8",
     "0x4ad58bc656304e6c3e96497f409ceacb829c0fd0",
     "0xe88a163221f5943c34984f64fdd17b359de8344d"
    ],
    "idleness": [
     "0x86e53f1775bdc173468d4fa2d87154dbbb0889f2"
    ],
    "slash": [
     "0x06aa1ca3cffdf648a4f4fa8a32db0304e9d98f03"
    ],
    "staking": [
     "0x711d111510af2bb35c3929b709677a1e9f8ffce2",
     "0x48c02be848a4f1f86dcff15f59ee080ee55ed186"
    ]
   }
  }
 },
 "events": {
  "bradbury": {
   "tribunal": [
    {
     "name": "ConvictedTribunalCausesCleared",
     "sig": "ConvictedTribunalCausesCleared(address,uint256)",
     "topic0": "0xd9b35c06e96c1def6a7520248a626951c4c7b4945bd30a97c4653ba79a068d81",
     "inputs": [
      {
       "name": "leader",
       "type": "address",
       "indexed": true
      },
      {
       "name": "clearedCauses",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "TribunalAppealCommitting",
     "sig": "TribunalAppealCommitting(bytes32,uint256,address)",
     "topic0": "0xec56dde2fbbc8a2028dec4e9ceb977d9cf695ad255e3997aea63a8f412604fa9",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "tribunalIndex",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "TribunalAppealCommittingFinalized",
     "sig": "TribunalAppealCommittingFinalized(bytes32,uint256,uint256)",
     "topic0": "0x9506786d8e5d3b7e2ee6ce9613a34952fc368967f9fb501444d3700dc0a0f524",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "tribunalIndex",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "timestamp",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "TribunalAppealFinalized",
     "sig": "TribunalAppealFinalized(bytes32,uint8,uint256,uint256)",
     "topic0": "0x812f5462ae8eb7e647903992840104270d82ba2c8ad5ed0e557aaa163371b54f",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "result",
       "type": "uint8",
       "indexed": false
      },
      {
       "name": "tribunalIndex",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "timestamp",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "TribunalAppealReady",
     "sig": "TribunalAppealReady(bytes32,uint256,uint256)",
     "topic0": "0x9bec88e75d748dae7b9a8165f6e5ce13dc12a4d8c37dbbab4832945267abfe67",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "tribunalIndex",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "quorumSnapshot",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "TribunalAppealRevealing",
     "sig": "TribunalAppealRevealing(bytes32,uint256,address)",
     "topic0": "0x2a20eb51503820997c10290f84016791d42289bf7a48cc566a59624b7ab1a750",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "tribunalIndex",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "TribunalAppealStarted",
     "sig": "TribunalAppealStarted(bytes32,address,uint256)",
     "topic0": "0x7ee2bbbd24bd23d68e7b75b100c007555b7660ebb4ddf29941968ed287123c4b",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "leader",
       "type": "address",
       "indexed": true
      },
      {
       "name": "tribunalIndex",
       "type": "uint256",
       "indexed": true
      }
     ]
    },
    {
     "name": "TribunalAppealVoteCommitted",
     "sig": "TribunalAppealVoteCommitted(bytes32,uint256,address)",
     "topic0": "0x6514dec7e5f5d7d0dcb8a6167531988b5ac3c442dffd89335942f1fbfa71dc57",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "tribunalIndex",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "TribunalAppealVoteRevealed",
     "sig": "TribunalAppealVoteRevealed(bytes32,uint256,address,uint8)",
     "topic0": "0xb3a6dcf1e56feb92caee0711bfd92afd8d3676f66a059b62cc0e4ab5dc461bf8",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "tribunalIndex",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      },
      {
       "name": "voteType",
       "type": "uint8",
       "indexed": false
      }
     ]
    },
    {
     "name": "TribunalInitializationProgress",
     "sig": "TribunalInitializationProgress(bytes32,uint256,uint256,uint256,uint256,uint256)",
     "topic0": "0xc111b840d5ed577065eebddb5ce4f52dcac512e53414aa031756e30af484dda2",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "tribunalIndex",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "electorateCursor",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "electorateCount",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "originalCursor",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "originalCount",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "TribunalSettlementCompleted",
     "sig": "TribunalSettlementCompleted(bytes32,uint256)",
     "topic0": "0xe71601ca9cd9282612040845b635844a7b69013f386d74a2381d82d8c90d9052",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "tribunalIndex",
       "type": "uint256",
       "indexed": true
      }
     ]
    },
    {
     "name": "TribunalSettlementQueued",
     "sig": "TribunalSettlementQueued(bytes32,uint256,uint256)",
     "topic0": "0x2e778cea13a38df604038d425b48a5cf55bb37fca1cafdaaff7bdb71715581c5",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "tribunalIndex",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "queueIndex",
       "type": "uint256",
       "indexed": false
      }
     ]
    }
   ],
   "main": [
    {
     "name": "TribunalAppealVoteCommitted",
     "sig": "TribunalAppealVoteCommitted(bytes32,uint256,address)",
     "topic0": "0x6514dec7e5f5d7d0dcb8a6167531988b5ac3c442dffd89335942f1fbfa71dc57",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "tribunalIndex",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "TribunalAppealVoteRevealed",
     "sig": "TribunalAppealVoteRevealed(bytes32,uint256,address,uint8)",
     "topic0": "0xb3a6dcf1e56feb92caee0711bfd92afd8d3676f66a059b62cc0e4ab5dc461bf8",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "tribunalIndex",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      },
      {
       "name": "voteType",
       "type": "uint8",
       "indexed": false
      }
     ]
    }
   ],
   "phases": [
    {
     "name": "TribunalAppealTriggered",
     "sig": "TribunalAppealTriggered(bytes32,address,uint256)",
     "topic0": "0x3a3e3bfd7e731f8bae8ff57c2df667edda5ada883afb3011ef0a3a2e2a8c4bff",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "slashedLeader",
       "type": "address",
       "indexed": true
      },
      {
       "name": "tribunalIndex",
       "type": "uint256",
       "indexed": false
      }
     ]
    }
   ],
   "idleness": [
    {
     "name": "BanPeriodSet",
     "sig": "BanPeriodSet(uint256)",
     "topic0": "0x8be8135ff2319c509dc1227a2691b8287e2ab89f44653db959abe0f5d21c7e94",
     "inputs": [
      {
       "name": "banPeriod",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ValidatorReceivedStrike",
     "sig": "ValidatorReceivedStrike(bytes32,address,uint256)",
     "topic0": "0x011db660736422079063bdb3ac138f72b65c93af71a43f774eb2ab9dc9b69adc",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "validator",
       "type": "address",
       "indexed": false
      },
      {
       "name": "strikes",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ValidatorsSlashed",
     "sig": "ValidatorsSlashed(bytes32,address[])",
     "topic0": "0x012b0c73d56588c456eb8716e637bd23551528c006cf91f70c8f2c9477cb7757",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "validators",
       "type": "address[]",
       "indexed": false
      }
     ]
    }
   ],
   "slash": [
    {
     "name": "EpochSlashPolicyCaptured",
     "sig": "EpochSlashPolicyCaptured(uint256,uint256,uint256)",
     "topic0": "0xc2ebd0c84a78ca3c548deb46f96056523d68b7a8f9114eeb831659ee26a67477",
     "inputs": [
      {
       "name": "epoch",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "maxPerEpoch",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "delayInEpochs",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "SlashEnacted",
     "sig": "SlashEnacted(address,uint256)",
     "topic0": "0xce0fb8cdb70dc98c87f1cc721bf4c7457c107596f205b8e742fcd57e2a64865c",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      },
      {
       "name": "epoch",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "SlashGovernanceDelaySet",
     "sig": "SlashGovernanceDelaySet(uint256)",
     "topic0": "0x8141bfcd4a37540213c32613ad0c4aaddfd96a515a0da21752effc5d2a0bc9c2",
     "inputs": [
      {
       "name": "delay",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "SlashPercentagesSet",
     "sig": "SlashPercentagesSet((uint256,uint256,uint256,uint256))",
     "topic0": "0x30e87f676daeb79824b16beb1020dbbe956c801d69938403de7fa676aab797a9",
     "inputs": [
      {
       "name": "",
       "type": "(uint256,uint256,uint256,uint256)",
       "indexed": false,
       "components": [
        {
         "name": "idleness",
         "type": "uint256"
        },
        {
         "name": "deterministicViolationValidator",
         "type": "uint256"
        },
        {
         "name": "deterministicViolationLeader",
         "type": "uint256"
        },
        {
         "name": "maxPerEpoch",
         "type": "uint256"
        }
       ]
      }
     ]
    },
    {
     "name": "SlashedFromIdleness",
     "sig": "SlashedFromIdleness(address,bytes32,uint256,uint256,uint8)",
     "topic0": "0x8bff456eb52695ca4babf087dfbced7da0eb81279f28380481066de4f2ebd4e1",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      },
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": false
      },
      {
       "name": "epoch",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "percentage",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "txStatus",
       "type": "uint8",
       "indexed": false
      }
     ]
    },
    {
     "name": "TribunalSlashPolicyCaptured",
     "sig": "TribunalSlashPolicyCaptured(bytes32,uint256,uint256,uint256)",
     "topic0": "0xb9d4a0af9f6d33971ebf9503d20431a2abdbea4bfa2008fd23f6b1d2df9badef",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "index",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "validatorRate",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "leaderRate",
       "type": "uint256",
       "indexed": false
      }
     ]
    }
   ],
   "staking": [
    {
     "name": "ValidatorBannedIdleness",
     "sig": "ValidatorBannedIdleness(address,bytes32,uint256,uint256)",
     "topic0": "0x46cda53c301fdcf68b170f57e98b59fbc32ad0d522bdd36278d635e4750ac520",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": false
      },
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": false
      },
      {
       "name": "bannedAt",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "bannedUntil",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ValidatorBanRemoved",
     "sig": "ValidatorBanRemoved(address)",
     "topic0": "0x14ad70993200099d43e1f87a4c680f1a748142d340ffc4197c6eb268a725622c",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": false
      }
     ]
    },
    {
     "name": "AllValidatorBansRemoved",
     "sig": "AllValidatorBansRemoved()",
     "topic0": "0x59dd5c64d1987c202422ae7f4a43661c8a5c1bc51299a1c3dd35c1546ee1842c",
     "inputs": []
    },
    {
     "name": "TemporaryValidatorBansRemovalProgress",
     "sig": "TemporaryValidatorBansRemovalProgress(uint256,uint256)",
     "topic0": "0x4a932ce66c89d4496ac7c6fa60ad5a769dc5a2d63c9fdcf3a82769a3d019a778",
     "inputs": [
      {
       "name": "removed",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "remaining",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "BulkUnbanStarted",
     "sig": "BulkUnbanStarted(uint256,uint256,uint256)",
     "topic0": "0xe68e44cad336d96d907f08b5bffdca3eeb5885aae3a39e0190a7ec87be86a06c",
     "inputs": [
      {
       "name": "jobId",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "end",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "historyVersion",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "BulkUnbanProgress",
     "sig": "BulkUnbanProgress(uint256,uint256,uint256,uint256,bool,bool)",
     "topic0": "0x01d4fdabb001dc31d6ee0d0a348567975cc4ce8a12598e49effac04ed2619d04",
     "inputs": [
      {
       "name": "jobId",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "processed",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "removed",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "nextIndex",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "done",
       "type": "bool",
       "indexed": false
      },
      {
       "name": "waitingForAllowance",
       "type": "bool",
       "indexed": false
      }
     ]
    },
    {
     "name": "BulkUnbanCanceled",
     "sig": "BulkUnbanCanceled(uint256)",
     "topic0": "0x1e9e353f0846a5e3759861443887300a65e6c9b0f1bda2eefd023d498f9447e8",
     "inputs": [
      {
       "name": "jobId",
       "type": "uint256",
       "indexed": true
      }
     ]
    },
    {
     "name": "ValidatorQuarantined",
     "sig": "ValidatorQuarantined(address,uint256)",
     "topic0": "0x6917318dac70d2950cf691aa372c972b60d4a75903e00a01f89a795a70de6837",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": false
      },
      {
       "name": "quarantinedAt",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ValidatorQuarantineRemoved",
     "sig": "ValidatorQuarantineRemoved(address)",
     "topic0": "0xafe1b5701d937b2e60b3848d1cfa44c92f6199d8e1c5bd2cec4ad0e153d078ab",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": false
      }
     ]
    },
    {
     "name": "QuarantinesCleanedUp",
     "sig": "QuarantinesCleanedUp(uint256,uint256,uint256)",
     "topic0": "0xb4f207e0214684d66dd78934d83387898879a85c2c2710e99ee7fc29d2aa320f",
     "inputs": [
      {
       "name": "startIndex",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "processedCount",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "nextIndex",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "JudiciallySuspended",
     "sig": "JudiciallySuspended(address,uint256)",
     "topic0": "0xa497a55fb9702dffa6585f501d53dc851ff2582fb3053fe1074b6936ec12724e",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      },
      {
       "name": "accusedAtEpoch",
       "type": "uint256",
       "indexed": true
      }
     ]
    },
    {
     "name": "JudicialCapacityReserved",
     "sig": "JudicialCapacityReserved(address)",
     "topic0": "0xca616db6f75018bda29b14b53c9a5934f5f2b18baa84d345c864f5a4ecd56283",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "JudicialCapacityReleased",
     "sig": "JudicialCapacityReleased(address,bool)",
     "topic0": "0x5ca92dd81e7f13192c8f642e792becc9e2800764e09dc1b427b43a219773cac2",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      },
      {
       "name": "restored",
       "type": "bool",
       "indexed": false
      }
     ]
    },
    {
     "name": "JudicialConvictionQueued",
     "sig": "JudicialConvictionQueued(address,bytes32)",
     "topic0": "0x14d1106bde7e90ff3bf5cb86f093f8063722cb31a0ceb9c934fe0ca244a4ebec",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      },
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      }
     ]
    },
    {
     "name": "JudicialConvictionMaterialized",
     "sig": "JudicialConvictionMaterialized(address,bytes32)",
     "topic0": "0x1636477ba8966f30e5300cfb959e03b4f029bce24af69d71aa1a502f81a360cb",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      },
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      }
     ]
    },
    {
     "name": "JudicialSuspensionSettled",
     "sig": "JudicialSuspensionSettled(address)",
     "topic0": "0x0ca478d3a6d73018da8e4b7f3642b70248c690b8b6d492b9a0e224f4229527fa",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "ValidatorSlash",
     "sig": "ValidatorSlash(address,uint256,uint256,uint256)",
     "topic0": "0xa627246e5775111863fbcde9461dd14307b2830d3cbe4c384728da5bb175fbe0",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": false
      },
      {
       "name": "validatorSlashing",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "delegatorSlashing",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "epoch",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ValidatorSlashProgress",
     "sig": "ValidatorSlashProgress(address,uint256,bool)",
     "topic0": "0x5f768440578f7f79af4b06a4b178908825eaa80bd3c265072bd0f619b05a0015",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      },
      {
       "name": "work",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "ready",
       "type": "bool",
       "indexed": false
      }
     ]
    },
    {
     "name": "ValidatorSlashRewardReserved",
     "sig": "ValidatorSlashRewardReserved(address,uint256,uint256,uint256)",
     "topic0": "0xc37acea6f7a2cc81ea0b4226c8e4eca273ae88f65b6d880bc7cd8845ea02e5f6",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      },
      {
       "name": "round",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "budget",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "totalWork",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ValidatorSlashRewardClaimed",
     "sig": "ValidatorSlashRewardClaimed(address,uint256,address,address,uint256)",
     "topic0": "0x40fa8d4a1e1e5197e1589604807da46f40bde5dc9d706c2937c87aada41a36d7",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      },
      {
       "name": "round",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "keeper",
       "type": "address",
       "indexed": true
      },
      {
       "name": "recipient",
       "type": "address",
       "indexed": false
      },
      {
       "name": "amount",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ValidatorSlashRewardSwept",
     "sig": "ValidatorSlashRewardSwept(address,uint256,address,uint256)",
     "topic0": "0xd94d18da0b835ed46dd9af15191f275c0ed6f98f69a202c4c6adfa8c35338f0e",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      },
      {
       "name": "round",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "caller",
       "type": "address",
       "indexed": true
      },
      {
       "name": "amount",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ValidatorSlashWorkCredited",
     "sig": "ValidatorSlashWorkCredited(address,uint256,address,uint256)",
     "topic0": "0x9fc1c62fd74ba52be2f5b9e901f2786a365db05e1fa51b37f10684f142dd0ea2",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      },
      {
       "name": "round",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "keeper",
       "type": "address",
       "indexed": true
      },
      {
       "name": "work",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ValidatorPrime",
     "sig": "ValidatorPrime(address,uint256,uint256,uint256,uint256,uint256)",
     "topic0": "0x83a4d1d5fed63cb49275488e05bc88ce0504f7542a75a6568e8922cbbe777505",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": false
      },
      {
       "name": "epoch",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "validatorRewards",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "delegatorRewards",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "feeRewards",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "feePenalties",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "EpochAdvance",
     "sig": "EpochAdvance(uint256)",
     "topic0": "0x98f021e0ecab7c38e92fb55a25d5d8d422d82e26b170cee83568d7d6221353af",
     "inputs": [
      {
       "name": "epoch",
       "type": "uint256",
       "indexed": false
      }
     ]
    }
   ]
  },
  "clarke": {
   "tribunal": [
    {
     "name": "ConvictedTribunalCausesCleared",
     "sig": "ConvictedTribunalCausesCleared(address,uint256)",
     "topic0": "0xd9b35c06e96c1def6a7520248a626951c4c7b4945bd30a97c4653ba79a068d81",
     "inputs": [
      {
       "name": "leader",
       "type": "address",
       "indexed": true
      },
      {
       "name": "clearedCauses",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "TribunalAppealCommitting",
     "sig": "TribunalAppealCommitting(bytes32,uint256,address)",
     "topic0": "0xec56dde2fbbc8a2028dec4e9ceb977d9cf695ad255e3997aea63a8f412604fa9",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "tribunalIndex",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "TribunalAppealCommittingFinalized",
     "sig": "TribunalAppealCommittingFinalized(bytes32,uint256,uint256)",
     "topic0": "0x9506786d8e5d3b7e2ee6ce9613a34952fc368967f9fb501444d3700dc0a0f524",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "tribunalIndex",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "timestamp",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "TribunalAppealFinalized",
     "sig": "TribunalAppealFinalized(bytes32,uint8,uint256,uint256)",
     "topic0": "0x812f5462ae8eb7e647903992840104270d82ba2c8ad5ed0e557aaa163371b54f",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "result",
       "type": "uint8",
       "indexed": false
      },
      {
       "name": "tribunalIndex",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "timestamp",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "TribunalAppealReady",
     "sig": "TribunalAppealReady(bytes32,uint256,uint256)",
     "topic0": "0x9bec88e75d748dae7b9a8165f6e5ce13dc12a4d8c37dbbab4832945267abfe67",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "tribunalIndex",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "quorumSnapshot",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "TribunalAppealRevealing",
     "sig": "TribunalAppealRevealing(bytes32,uint256,address)",
     "topic0": "0x2a20eb51503820997c10290f84016791d42289bf7a48cc566a59624b7ab1a750",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "tribunalIndex",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "TribunalAppealStarted",
     "sig": "TribunalAppealStarted(bytes32,address,uint256)",
     "topic0": "0x7ee2bbbd24bd23d68e7b75b100c007555b7660ebb4ddf29941968ed287123c4b",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "leader",
       "type": "address",
       "indexed": true
      },
      {
       "name": "tribunalIndex",
       "type": "uint256",
       "indexed": true
      }
     ]
    },
    {
     "name": "TribunalAppealVoteCommitted",
     "sig": "TribunalAppealVoteCommitted(bytes32,uint256,address)",
     "topic0": "0x6514dec7e5f5d7d0dcb8a6167531988b5ac3c442dffd89335942f1fbfa71dc57",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "tribunalIndex",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "TribunalAppealVoteRevealed",
     "sig": "TribunalAppealVoteRevealed(bytes32,uint256,address,uint8)",
     "topic0": "0xb3a6dcf1e56feb92caee0711bfd92afd8d3676f66a059b62cc0e4ab5dc461bf8",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "tribunalIndex",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      },
      {
       "name": "voteType",
       "type": "uint8",
       "indexed": false
      }
     ]
    },
    {
     "name": "TribunalInitializationProgress",
     "sig": "TribunalInitializationProgress(bytes32,uint256,uint256,uint256,uint256,uint256)",
     "topic0": "0xc111b840d5ed577065eebddb5ce4f52dcac512e53414aa031756e30af484dda2",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "tribunalIndex",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "electorateCursor",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "electorateCount",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "originalCursor",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "originalCount",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "TribunalSettlementCompleted",
     "sig": "TribunalSettlementCompleted(bytes32,uint256)",
     "topic0": "0xe71601ca9cd9282612040845b635844a7b69013f386d74a2381d82d8c90d9052",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "tribunalIndex",
       "type": "uint256",
       "indexed": true
      }
     ]
    },
    {
     "name": "TribunalSettlementQueued",
     "sig": "TribunalSettlementQueued(bytes32,uint256,uint256)",
     "topic0": "0x2e778cea13a38df604038d425b48a5cf55bb37fca1cafdaaff7bdb71715581c5",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "tribunalIndex",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "queueIndex",
       "type": "uint256",
       "indexed": false
      }
     ]
    }
   ],
   "main": [
    {
     "name": "TribunalAppealVoteCommitted",
     "sig": "TribunalAppealVoteCommitted(bytes32,uint256,address)",
     "topic0": "0x6514dec7e5f5d7d0dcb8a6167531988b5ac3c442dffd89335942f1fbfa71dc57",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "tribunalIndex",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "TribunalAppealVoteRevealed",
     "sig": "TribunalAppealVoteRevealed(bytes32,uint256,address,uint8)",
     "topic0": "0xb3a6dcf1e56feb92caee0711bfd92afd8d3676f66a059b62cc0e4ab5dc461bf8",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "tribunalIndex",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      },
      {
       "name": "voteType",
       "type": "uint8",
       "indexed": false
      }
     ]
    }
   ],
   "phases": [
    {
     "name": "TribunalAppealTriggered",
     "sig": "TribunalAppealTriggered(bytes32,address,uint256)",
     "topic0": "0x3a3e3bfd7e731f8bae8ff57c2df667edda5ada883afb3011ef0a3a2e2a8c4bff",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "slashedLeader",
       "type": "address",
       "indexed": true
      },
      {
       "name": "tribunalIndex",
       "type": "uint256",
       "indexed": false
      }
     ]
    }
   ],
   "idleness": [
    {
     "name": "BanPeriodSet",
     "sig": "BanPeriodSet(uint256)",
     "topic0": "0x8be8135ff2319c509dc1227a2691b8287e2ab89f44653db959abe0f5d21c7e94",
     "inputs": [
      {
       "name": "banPeriod",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ValidatorReceivedStrike",
     "sig": "ValidatorReceivedStrike(bytes32,address,uint256)",
     "topic0": "0x011db660736422079063bdb3ac138f72b65c93af71a43f774eb2ab9dc9b69adc",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "validator",
       "type": "address",
       "indexed": false
      },
      {
       "name": "strikes",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ValidatorsSlashed",
     "sig": "ValidatorsSlashed(bytes32,address[])",
     "topic0": "0x012b0c73d56588c456eb8716e637bd23551528c006cf91f70c8f2c9477cb7757",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "validators",
       "type": "address[]",
       "indexed": false
      }
     ]
    }
   ],
   "slash": [
    {
     "name": "EpochSlashPolicyCaptured",
     "sig": "EpochSlashPolicyCaptured(uint256,uint256,uint256)",
     "topic0": "0xc2ebd0c84a78ca3c548deb46f96056523d68b7a8f9114eeb831659ee26a67477",
     "inputs": [
      {
       "name": "epoch",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "maxPerEpoch",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "delayInEpochs",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "SlashEnacted",
     "sig": "SlashEnacted(address,uint256)",
     "topic0": "0xce0fb8cdb70dc98c87f1cc721bf4c7457c107596f205b8e742fcd57e2a64865c",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      },
      {
       "name": "epoch",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "SlashGovernanceDelaySet",
     "sig": "SlashGovernanceDelaySet(uint256)",
     "topic0": "0x8141bfcd4a37540213c32613ad0c4aaddfd96a515a0da21752effc5d2a0bc9c2",
     "inputs": [
      {
       "name": "delay",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "SlashPercentagesSet",
     "sig": "SlashPercentagesSet((uint256,uint256,uint256,uint256))",
     "topic0": "0x30e87f676daeb79824b16beb1020dbbe956c801d69938403de7fa676aab797a9",
     "inputs": [
      {
       "name": "",
       "type": "(uint256,uint256,uint256,uint256)",
       "indexed": false,
       "components": [
        {
         "name": "idleness",
         "type": "uint256"
        },
        {
         "name": "deterministicViolationValidator",
         "type": "uint256"
        },
        {
         "name": "deterministicViolationLeader",
         "type": "uint256"
        },
        {
         "name": "maxPerEpoch",
         "type": "uint256"
        }
       ]
      }
     ]
    },
    {
     "name": "SlashedFromIdleness",
     "sig": "SlashedFromIdleness(address,bytes32,uint256,uint256,uint8)",
     "topic0": "0x8bff456eb52695ca4babf087dfbced7da0eb81279f28380481066de4f2ebd4e1",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      },
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": false
      },
      {
       "name": "epoch",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "percentage",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "txStatus",
       "type": "uint8",
       "indexed": false
      }
     ]
    },
    {
     "name": "TribunalSlashPolicyCaptured",
     "sig": "TribunalSlashPolicyCaptured(bytes32,uint256,uint256,uint256)",
     "topic0": "0xb9d4a0af9f6d33971ebf9503d20431a2abdbea4bfa2008fd23f6b1d2df9badef",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "index",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "validatorRate",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "leaderRate",
       "type": "uint256",
       "indexed": false
      }
     ]
    }
   ],
   "staking": [
    {
     "name": "ValidatorBannedIdleness",
     "sig": "ValidatorBannedIdleness(address,bytes32,uint256,uint256)",
     "topic0": "0x46cda53c301fdcf68b170f57e98b59fbc32ad0d522bdd36278d635e4750ac520",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": false
      },
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": false
      },
      {
       "name": "bannedAt",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "bannedUntil",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ValidatorBanRemoved",
     "sig": "ValidatorBanRemoved(address)",
     "topic0": "0x14ad70993200099d43e1f87a4c680f1a748142d340ffc4197c6eb268a725622c",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": false
      }
     ]
    },
    {
     "name": "AllValidatorBansRemoved",
     "sig": "AllValidatorBansRemoved()",
     "topic0": "0x59dd5c64d1987c202422ae7f4a43661c8a5c1bc51299a1c3dd35c1546ee1842c",
     "inputs": []
    },
    {
     "name": "TemporaryValidatorBansRemovalProgress",
     "sig": "TemporaryValidatorBansRemovalProgress(uint256,uint256)",
     "topic0": "0x4a932ce66c89d4496ac7c6fa60ad5a769dc5a2d63c9fdcf3a82769a3d019a778",
     "inputs": [
      {
       "name": "removed",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "remaining",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "BulkUnbanStarted",
     "sig": "BulkUnbanStarted(uint256,uint256,uint256)",
     "topic0": "0xe68e44cad336d96d907f08b5bffdca3eeb5885aae3a39e0190a7ec87be86a06c",
     "inputs": [
      {
       "name": "jobId",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "end",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "historyVersion",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "BulkUnbanProgress",
     "sig": "BulkUnbanProgress(uint256,uint256,uint256,uint256,bool,bool)",
     "topic0": "0x01d4fdabb001dc31d6ee0d0a348567975cc4ce8a12598e49effac04ed2619d04",
     "inputs": [
      {
       "name": "jobId",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "processed",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "removed",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "nextIndex",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "done",
       "type": "bool",
       "indexed": false
      },
      {
       "name": "waitingForAllowance",
       "type": "bool",
       "indexed": false
      }
     ]
    },
    {
     "name": "BulkUnbanCanceled",
     "sig": "BulkUnbanCanceled(uint256)",
     "topic0": "0x1e9e353f0846a5e3759861443887300a65e6c9b0f1bda2eefd023d498f9447e8",
     "inputs": [
      {
       "name": "jobId",
       "type": "uint256",
       "indexed": true
      }
     ]
    },
    {
     "name": "ValidatorQuarantined",
     "sig": "ValidatorQuarantined(address,uint256)",
     "topic0": "0x6917318dac70d2950cf691aa372c972b60d4a75903e00a01f89a795a70de6837",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": false
      },
      {
       "name": "quarantinedAt",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ValidatorQuarantineRemoved",
     "sig": "ValidatorQuarantineRemoved(address)",
     "topic0": "0xafe1b5701d937b2e60b3848d1cfa44c92f6199d8e1c5bd2cec4ad0e153d078ab",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": false
      }
     ]
    },
    {
     "name": "QuarantinesCleanedUp",
     "sig": "QuarantinesCleanedUp(uint256,uint256,uint256)",
     "topic0": "0xb4f207e0214684d66dd78934d83387898879a85c2c2710e99ee7fc29d2aa320f",
     "inputs": [
      {
       "name": "startIndex",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "processedCount",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "nextIndex",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "JudiciallySuspended",
     "sig": "JudiciallySuspended(address,uint256)",
     "topic0": "0xa497a55fb9702dffa6585f501d53dc851ff2582fb3053fe1074b6936ec12724e",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      },
      {
       "name": "accusedAtEpoch",
       "type": "uint256",
       "indexed": true
      }
     ]
    },
    {
     "name": "JudicialCapacityReserved",
     "sig": "JudicialCapacityReserved(address)",
     "topic0": "0xca616db6f75018bda29b14b53c9a5934f5f2b18baa84d345c864f5a4ecd56283",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "JudicialCapacityReleased",
     "sig": "JudicialCapacityReleased(address,bool)",
     "topic0": "0x5ca92dd81e7f13192c8f642e792becc9e2800764e09dc1b427b43a219773cac2",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      },
      {
       "name": "restored",
       "type": "bool",
       "indexed": false
      }
     ]
    },
    {
     "name": "JudicialConvictionQueued",
     "sig": "JudicialConvictionQueued(address,bytes32)",
     "topic0": "0x14d1106bde7e90ff3bf5cb86f093f8063722cb31a0ceb9c934fe0ca244a4ebec",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      },
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      }
     ]
    },
    {
     "name": "JudicialConvictionMaterialized",
     "sig": "JudicialConvictionMaterialized(address,bytes32)",
     "topic0": "0x1636477ba8966f30e5300cfb959e03b4f029bce24af69d71aa1a502f81a360cb",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      },
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      }
     ]
    },
    {
     "name": "JudicialSuspensionSettled",
     "sig": "JudicialSuspensionSettled(address)",
     "topic0": "0x0ca478d3a6d73018da8e4b7f3642b70248c690b8b6d492b9a0e224f4229527fa",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "ValidatorSlash",
     "sig": "ValidatorSlash(address,uint256,uint256,uint256)",
     "topic0": "0xa627246e5775111863fbcde9461dd14307b2830d3cbe4c384728da5bb175fbe0",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": false
      },
      {
       "name": "validatorSlashing",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "delegatorSlashing",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "epoch",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ValidatorSlashProgress",
     "sig": "ValidatorSlashProgress(address,uint256,bool)",
     "topic0": "0x5f768440578f7f79af4b06a4b178908825eaa80bd3c265072bd0f619b05a0015",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      },
      {
       "name": "work",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "ready",
       "type": "bool",
       "indexed": false
      }
     ]
    },
    {
     "name": "ValidatorSlashRewardReserved",
     "sig": "ValidatorSlashRewardReserved(address,uint256,uint256,uint256)",
     "topic0": "0xc37acea6f7a2cc81ea0b4226c8e4eca273ae88f65b6d880bc7cd8845ea02e5f6",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      },
      {
       "name": "round",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "budget",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "totalWork",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ValidatorSlashRewardClaimed",
     "sig": "ValidatorSlashRewardClaimed(address,uint256,address,address,uint256)",
     "topic0": "0x40fa8d4a1e1e5197e1589604807da46f40bde5dc9d706c2937c87aada41a36d7",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      },
      {
       "name": "round",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "keeper",
       "type": "address",
       "indexed": true
      },
      {
       "name": "recipient",
       "type": "address",
       "indexed": false
      },
      {
       "name": "amount",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ValidatorSlashRewardSwept",
     "sig": "ValidatorSlashRewardSwept(address,uint256,address,uint256)",
     "topic0": "0xd94d18da0b835ed46dd9af15191f275c0ed6f98f69a202c4c6adfa8c35338f0e",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      },
      {
       "name": "round",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "caller",
       "type": "address",
       "indexed": true
      },
      {
       "name": "amount",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ValidatorSlashWorkCredited",
     "sig": "ValidatorSlashWorkCredited(address,uint256,address,uint256)",
     "topic0": "0x9fc1c62fd74ba52be2f5b9e901f2786a365db05e1fa51b37f10684f142dd0ea2",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": true
      },
      {
       "name": "round",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "keeper",
       "type": "address",
       "indexed": true
      },
      {
       "name": "work",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ValidatorPrime",
     "sig": "ValidatorPrime(address,uint256,uint256,uint256,uint256,uint256)",
     "topic0": "0x83a4d1d5fed63cb49275488e05bc88ce0504f7542a75a6568e8922cbbe777505",
     "inputs": [
      {
       "name": "validator",
       "type": "address",
       "indexed": false
      },
      {
       "name": "epoch",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "validatorRewards",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "delegatorRewards",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "feeRewards",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "feePenalties",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "EpochAdvance",
     "sig": "EpochAdvance(uint256)",
     "topic0": "0x98f021e0ecab7c38e92fb55a25d5d8d422d82e26b170cee83568d7d6221353af",
     "inputs": [
      {
       "name": "epoch",
       "type": "uint256",
       "indexed": false
      }
     ]
    }
   ]
  }
 }
};
