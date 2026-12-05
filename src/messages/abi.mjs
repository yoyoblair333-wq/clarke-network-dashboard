// Written by scripts/extract-message-abis.mjs from genlayerlabs/genlayer-networks at f1f0c92ab7503eb127c1b55d8e300359a08a9242. Do not edit by hand.
// Event fragments of Messages and MessagePayments (all) and ConsensusMainWithFees (message, creation and finalisation
// events only), per deployment, with the deployment addresses. sha256 of each source artifact is in source.files.
export default {
 "source": {
  "repo": "genlayerlabs/genlayer-networks",
  "commit": "f1f0c92ab7503eb127c1b55d8e300359a08a9242",
  "files": {
   "bradbury-phase-3/abi/Messages.sol/Messages.json": "6d9e52c2f6797f964b6a1515746c008f46c13736e9920336ed0968e63a2911df",
   "bradbury-phase-3/abi/MessagePayments.sol/MessagePayments.json": "897c06751a7e0babb25ddfa5db60be363129b01e77e1486d1e563c34c194efaf",
   "bradbury-phase-3/abi/ConsensusMainWithFees.sol/ConsensusMainWithFees.json": "67c19876db76de5ae7b23e51b1343f623a3a99904156101386117e25baf02bc9",
   "clarke/abi/Messages.sol/Messages.json": "c04af2e5298458cb6613d75102b95442a298d160ebb5c51a939fe4c16d5e930b",
   "clarke/abi/MessagePayments.sol/MessagePayments.json": "62de9473bcbdf7a422bf195d3fa6870b4e9cffa44df1843d0ef54154bbb2f250",
   "clarke/abi/ConsensusMainWithFees.sol/ConsensusMainWithFees.json": "615d7fd77c480f15e137ab7bd95d5ab063248b2c9d20cb8f37d4a4449a8abeba"
  }
 },
 "deployments": {
  "bradbury": {
   "folder": "bradbury-phase-3",
   "network": "genlayerOrbitTestnet",
   "set": "deployment_bradbury_phase_3",
   "messages": "0x6de24de6299c81e4302d12a53191b204c8924c79",
   "payments": "0x57edad932353136ca5b4763a10020faf9ae6107b",
   "main": "0x0f4f0e05475723790e4a2ed0598370783c300926"
  },
  "clarke": {
   "folder": "clarke",
   "network": "genlayerOrbitTestnet",
   "set": "deployment_clarke",
   "messages": "0x9340438064e2b0479427629b7f4766896445e2c7",
   "payments": "0xf3d9c608c8518c1932665bf451ab98fa6cce6e77",
   "main": "0xa44222e0bedab12329557499ae6e555b1c9d02ee"
  }
 },
 "events": {
  "bradbury": {
   "messages": [
    {
     "name": "AcceptanceMessageUnbacked",
     "sig": "AcceptanceMessageUnbacked(bytes32,uint256)",
     "topic0": "0x9e300d06cf14f346d0093c0920cfb63e577c3de7ec53b407c8ad31384f94d7d4",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "messageIndex",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalGasCeilingBpsSet",
     "sig": "ExternalGasCeilingBpsSet(uint256)",
     "topic0": "0x46b17b8ac4ee73a049b605d2b1d6f321aedc83910cca2e3ef4f308c6a6cca358",
     "inputs": [
      {
       "name": "bps",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalMessageFailedRefundable",
     "sig": "ExternalMessageFailedRefundable(bytes32,bytes32,uint256,uint256,address)",
     "topic0": "0xb515285add948ffd0725d94aaf22817c9da0c499a9358ab7cfd76453cd0ef7a6",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "msgId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "msgIndex",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "value",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "recipient",
       "type": "address",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalOnAcceptanceMessageCancelled",
     "sig": "ExternalOnAcceptanceMessageCancelled(bytes32,uint256)",
     "topic0": "0x33ced687310ca0b4266af10e35128509153e16cb0a26ddc93278933d2753f842",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "messageIndex",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "GenConsensusSet",
     "sig": "GenConsensusSet(address)",
     "topic0": "0xd71cb382901878f93a93cfcb156c01d64cdba2518bf373f5c8281994d4d3d750",
     "inputs": [
      {
       "name": "genConsensus",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "GenManagerSet",
     "sig": "GenManagerSet(address)",
     "topic0": "0x117fe844b219100c9507f8cf3f99af5402ba25dc7c30bdc0cc37dcae23ec24c7",
     "inputs": [
      {
       "name": "genManager",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "Initialized",
     "sig": "Initialized(uint64)",
     "topic0": "0xc7f505b2f371ae2175ee4913f4499e1f2633a7b5936321eed1cdaeb6115181d2",
     "inputs": [
      {
       "name": "version",
       "type": "uint64",
       "indexed": false
      }
     ]
    },
    {
     "name": "InternalMessageEffectCommitted",
     "sig": "InternalMessageEffectCommitted(bytes32,bytes32,bytes32,bytes32)",
     "topic0": "0x62fe32767dfa79584c6a843d9fa0c0e2145738e8d756face8b71bba77be5716b",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "logicalOccurrence",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "generationEffectId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "childTxId",
       "type": "bytes32",
       "indexed": false
      }
     ]
    },
    {
     "name": "MaxAllocatedMessagesSet",
     "sig": "MaxAllocatedMessagesSet(uint256)",
     "topic0": "0x793474085a3b2169e01d60d064f31a4165fd3f26b4985be48ca89f73ccc3ed3c",
     "inputs": [
      {
       "name": "maxAllocatedMessages",
       "type": "uint256",
       "indexed": true
      }
     ]
    },
    {
     "name": "MaxInternalMessageBatchSizeSet",
     "sig": "MaxInternalMessageBatchSizeSet(uint256)",
     "topic0": "0x0bae910a51baa5d145a769fe2df5899585be7172ecbb9165de1c4440daa429de",
     "inputs": [
      {
       "name": "maxInternalMessageBatchSize",
       "type": "uint256",
       "indexed": true
      }
     ]
    },
    {
     "name": "MessageExternalError",
     "sig": "MessageExternalError(bytes32,bytes32,bytes)",
     "topic0": "0x5ae8e754fbc8b7b56c89e264bdcd8bb847036b23ac1a0f791f48b62438f2bab9",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "msgId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "reason",
       "type": "bytes",
       "indexed": false
      }
     ]
    },
    {
     "name": "MessageExternalGasLimitExceeded",
     "sig": "MessageExternalGasLimitExceeded(bytes32,bytes32,uint256,uint256)",
     "topic0": "0xb38c7fe80fa7ac43df0e042b7bb5ce8db00175d644edc94afea5c5298653ec39",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "msgId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "requestedGas",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "executionCapacity",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "MessageExternalOutOfGas",
     "sig": "MessageExternalOutOfGas(bytes32,bytes32,uint256)",
     "topic0": "0x97a034ff8fab7e4de24992575acaa9eb95a9c48411292c420aa711b24405811c",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "msgId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "gasRemaining",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "MessagesOnAcceptance",
     "sig": "MessagesOnAcceptance(bytes32,bytes32)",
     "topic0": "0xd47891a6ff5220ec24aa936c97085771a5c665b9b42f318ee779ff7dba9afedf",
     "inputs": [
      {
       "name": "tx_id",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "msgId",
       "type": "bytes32",
       "indexed": true
      }
     ]
    },
    {
     "name": "MessagesOnFinalization",
     "sig": "MessagesOnFinalization(bytes32,bytes32)",
     "topic0": "0x1a2b93b175bf31d44b127b5c4c0f72cbf128f5230ad594a52a00dfa559c96b51",
     "inputs": [
      {
       "name": "tx_id",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "msgId",
       "type": "bytes32",
       "indexed": true
      }
     ]
    },
    {
     "name": "MinGasPerMessageSet",
     "sig": "MinGasPerMessageSet(uint256)",
     "topic0": "0x7d17c3883cb42fae97c4cf9018f8584b90230610fc305ca7cc3c64e67bf0d86c",
     "inputs": [
      {
       "name": "minGasPerMessage",
       "type": "uint256",
       "indexed": true
      }
     ]
    },
    {
     "name": "MinGasToCatchAndHandleSet",
     "sig": "MinGasToCatchAndHandleSet(uint256)",
     "topic0": "0xa178f61ad9dc567929dd4655ec5b9534714a6b267d0e91a17808c9a8f7e5b3a6",
     "inputs": [
      {
       "name": "minGasToCatchAndHandle",
       "type": "uint256",
       "indexed": true
      }
     ]
    },
    {
     "name": "OwnershipTransferStarted",
     "sig": "OwnershipTransferStarted(address,address)",
     "topic0": "0x38d16b8cac22d99fc7c124b9cd0de2d3fa1faef420bfe791d8c362d765e22700",
     "inputs": [
      {
       "name": "previousOwner",
       "type": "address",
       "indexed": true
      },
      {
       "name": "newOwner",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "OwnershipTransferred",
     "sig": "OwnershipTransferred(address,address)",
     "topic0": "0x8be0079c531659141344cd1fd0a4f28419497f9722a3daafe3b4186f6b6457e0",
     "inputs": [
      {
       "name": "previousOwner",
       "type": "address",
       "indexed": true
      },
      {
       "name": "newOwner",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "UseMinGasPerMessageSet",
     "sig": "UseMinGasPerMessageSet(bool)",
     "topic0": "0xbde62b41f294597ebf7561ba729aa2f6c859938e08c1663ca28c1dac6f42c1bb",
     "inputs": [
      {
       "name": "useMinGasPerMessage",
       "type": "bool",
       "indexed": true
      }
     ]
    }
   ],
   "payments": [
    {
     "name": "CreatedTransaction",
     "sig": "CreatedTransaction(bytes32,uint256)",
     "topic0": "0x8620e7f03a280a3d2aa84bd41ba19524c2d7f1dbfa9d79cb81877b0f8c963f9b",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "txSlot",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalExecRemainderSettled",
     "sig": "ExternalExecRemainderSettled(bytes32,address,uint256)",
     "topic0": "0x322c30f7e1f1c98bb31c4b3e48e826071416d2e4df401892caec44b44ef87050",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "origin",
       "type": "address",
       "indexed": true
      },
      {
       "name": "remainder",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalExecRemainderSettlementFailed",
     "sig": "ExternalExecRemainderSettlementFailed(bytes32,address,uint256)",
     "topic0": "0x373652e5f7b337ceae069b71d4a8c06da4bd2feaa7b125e2ed0baa48b7066cd4",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "origin",
       "type": "address",
       "indexed": true
      },
      {
       "name": "remainder",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalMessageExecutionReimbursed",
     "sig": "ExternalMessageExecutionReimbursed(bytes32,uint256,address,uint256,uint256,uint256,uint256)",
     "topic0": "0xd27779f701a0e7e0aa455b888c4339114c5e3aabe5865451115cf54089554eb3",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "msgIdx",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "executor",
       "type": "address",
       "indexed": true
      },
      {
       "name": "gasUsed",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "lockedGasPrice",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "reimbursement",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "refundToOrigin",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalMessageExecutionReleased",
     "sig": "ExternalMessageExecutionReleased(bytes32,uint256,uint256)",
     "topic0": "0x84333ceca6da7d9ca4f508ca795a9b5b348b64b151ec1bb8285b9ac928114e06",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "msgIdx",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "reservation",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalMessageExecutionReserved",
     "sig": "ExternalMessageExecutionReserved(bytes32,uint256,bytes32,uint256,uint256,uint256)",
     "topic0": "0x91f73961681644914002d73b0db94076080dd6a75cbbf336ef513e7c541816c9",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "msgIdx",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "callKey",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "gasLimit",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "lockedGasPrice",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "reservation",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalMessageExecutionUnfunded",
     "sig": "ExternalMessageExecutionUnfunded(bytes32,uint256,uint256)",
     "topic0": "0x5c35253d8f0a9bd6418a46dab7cc014664e6dd2f1a6bb26b3c7b22e2f7a27729",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "msgIdx",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "required",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalMessageFreezeReleased",
     "sig": "ExternalMessageFreezeReleased(bytes32)",
     "topic0": "0x7de3db6e682337b1717ea39ab5cc28fd06d97d00b5a3ed58844360be92ee14a8",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      }
     ]
    },
    {
     "name": "ExternalMessageRefundOwed",
     "sig": "ExternalMessageRefundOwed(bytes32,address,uint256,bool)",
     "topic0": "0x3d55a785be4b3ac761db916a7d19448d269c5ef3c822c66820df0216d8de4d27",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "recipient",
       "type": "address",
       "indexed": true
      },
      {
       "name": "value",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "toGhost",
       "type": "bool",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalMessageReimbursementFailed",
     "sig": "ExternalMessageReimbursementFailed(bytes32,uint256,address,uint256)",
     "topic0": "0x4e7c3ddf107b1920adf65733c14360fe1b69f17e84e01f747403676ecc60eec7",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "msgIdx",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "executor",
       "type": "address",
       "indexed": true
      },
      {
       "name": "reimbursement",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalMessageValueClaimed",
     "sig": "ExternalMessageValueClaimed(bytes32,address,address,uint256)",
     "topic0": "0xef2163bdf10b9fe0826602c47eadcbb42d26d424da38158371fe5f434ffe746d",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "supplier",
       "type": "address",
       "indexed": true
      },
      {
       "name": "to",
       "type": "address",
       "indexed": true
      },
      {
       "name": "value",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalMessageValueRefunded",
     "sig": "ExternalMessageValueRefunded(bytes32,address,uint256)",
     "topic0": "0x892fb60b7690da1d057c49e27e664acd1eaa85d961b58550bc297c6a0b9d3ad4",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "supplier",
       "type": "address",
       "indexed": true
      },
      {
       "name": "value",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalMessageValueReturnedToGhost",
     "sig": "ExternalMessageValueReturnedToGhost(bytes32,address,uint256)",
     "topic0": "0xd9367240840b05473f809ba22fb94c8f0992a826e7b055ccc2c1be0782a89d0e",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "ghost",
       "type": "address",
       "indexed": true
      },
      {
       "name": "value",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalMessagesFrozen",
     "sig": "ExternalMessagesFrozen(bytes32,uint256,uint256)",
     "topic0": "0x373b20baf6dd7bcbfc04d3a9fd6c3e6f1dcb6aa6f17f4856442b2367efca3552",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "declaredValue",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "availableLimit",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "GhostValueRefunded",
     "sig": "GhostValueRefunded(bytes32,address,address,uint256)",
     "topic0": "0xdcb2cf26feb579fcfdd0dae9518a2dde6e46b480381afd555cef3d4de7c2c0d7",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "ghost",
       "type": "address",
       "indexed": true
      },
      {
       "name": "to",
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
     "name": "Initialized",
     "sig": "Initialized(uint64)",
     "topic0": "0xc7f505b2f371ae2175ee4913f4499e1f2633a7b5936321eed1cdaeb6115181d2",
     "inputs": [
      {
       "name": "version",
       "type": "uint64",
       "indexed": false
      }
     ]
    },
    {
     "name": "InternalChildFeeSetupFailed",
     "sig": "InternalChildFeeSetupFailed(bytes32,bytes32,address,uint256)",
     "topic0": "0xa178d774be5f202ee28d39b9d4bfd26a2c88019acbb3affc0838e5fec9fe7a11",
     "inputs": [
      {
       "name": "parentTxId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "childTxId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "recipient",
       "type": "address",
       "indexed": true
      },
      {
       "name": "messageIndex",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "InternalChildValueRefunded",
     "sig": "InternalChildValueRefunded(bytes32,address,uint256)",
     "topic0": "0xef63445b77e2914a5d7cedba1cd22cc9aa62ec9254965d79c61abd6334fd9edb",
     "inputs": [
      {
       "name": "parentTxId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "ghost",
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
     "name": "InternalMessageCreationFailed",
     "sig": "InternalMessageCreationFailed(bytes32,address,uint256)",
     "topic0": "0x49d1842a33c3ffa3a698587d24e824cde07c30c4c11d34ca967294d919e16dd4",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "recipient",
       "type": "address",
       "indexed": true
      },
      {
       "name": "messageIndex",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "InternalMessageProcessed",
     "sig": "InternalMessageProcessed(bytes32,address,address)",
     "topic0": "0xfcd4925545581224af98ce36b42d51bb88917ea0c3fe675c27e1df1a22282555",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "recipient",
       "type": "address",
       "indexed": true
      },
      {
       "name": "activator",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "NewTransaction",
     "sig": "NewTransaction(bytes32,address,address)",
     "topic0": "0xdab9102861c7483a187584d6371d88316f005af507982ccf95c110879f3ed5a5",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "recipient",
       "type": "address",
       "indexed": true
      },
      {
       "name": "activator",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "OwnershipTransferStarted",
     "sig": "OwnershipTransferStarted(address,address)",
     "topic0": "0x38d16b8cac22d99fc7c124b9cd0de2d3fa1faef420bfe791d8c362d765e22700",
     "inputs": [
      {
       "name": "previousOwner",
       "type": "address",
       "indexed": true
      },
      {
       "name": "newOwner",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "OwnershipTransferred",
     "sig": "OwnershipTransferred(address,address)",
     "topic0": "0x8be0079c531659141344cd1fd0a4f28419497f9722a3daafe3b4186f6b6457e0",
     "inputs": [
      {
       "name": "previousOwner",
       "type": "address",
       "indexed": true
      },
      {
       "name": "newOwner",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "TerminalSettlementArmed",
     "sig": "TerminalSettlementArmed(bytes32,uint8,uint256)",
     "topic0": "0x0301d30802c60b12725abd7ddc9c6dd5298d1f30a645a9918aa45d43cb0b0bb8",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "source",
       "type": "uint8",
       "indexed": true
      },
      {
       "name": "entitlement",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "UnissuedMessagesAtFinalization",
     "sig": "UnissuedMessagesAtFinalization(bytes32,uint256,uint256)",
     "topic0": "0x6565c26927b368d6e75314c8bf1c1e2847f1cdd47b89e10ae002a2889da4d150",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "totalUnissuedValue",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "unissuedCount",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ValueWithdrawalFailed",
     "sig": "ValueWithdrawalFailed(bytes32,address,uint256)",
     "topic0": "0xd7d0ee861c0ebf42599b922e8f4ad0cafed951841610157bcd56110f49ced8ee",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "recipient",
       "type": "address",
       "indexed": true
      },
      {
       "name": "value",
       "type": "uint256",
       "indexed": false
      }
     ]
    }
   ],
   "main": [
    {
     "name": "CreatedTransaction",
     "sig": "CreatedTransaction(bytes32,uint256)",
     "topic0": "0x8620e7f03a280a3d2aa84bd41ba19524c2d7f1dbfa9d79cb81877b0f8c963f9b",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "txSlot",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "FinalizationEffectsDeferred",
     "sig": "FinalizationEffectsDeferred(bytes32,uint256,address)",
     "topic0": "0x7ae5cef8e39eabf59904ce54b972096c9a1368e25c8ac7f0ccb61ca5d3687357",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "decisionId",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "recipient",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "InternalMessageProcessed",
     "sig": "InternalMessageProcessed(bytes32,address,address)",
     "topic0": "0xfcd4925545581224af98ce36b42d51bb88917ea0c3fe675c27e1df1a22282555",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "recipient",
       "type": "address",
       "indexed": true
      },
      {
       "name": "activator",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "NewTransaction",
     "sig": "NewTransaction(bytes32,address,address)",
     "topic0": "0xdab9102861c7483a187584d6371d88316f005af507982ccf95c110879f3ed5a5",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "recipient",
       "type": "address",
       "indexed": true
      },
      {
       "name": "activator",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "TransactionAccepted",
     "sig": "TransactionAccepted(bytes32)",
     "topic0": "0xf250caa116f9eac0e4e82d403f131ce0a520b6c232dbcbe270b3729b0aaca09e",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      }
     ]
    },
    {
     "name": "TransactionCancelled",
     "sig": "TransactionCancelled(bytes32,address)",
     "topic0": "0x0a94f6cf3e473cb72e765b24d1365bfcbef8d31a73215bb27e50df39757f578a",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "cancelledBy",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "TransactionFinalized",
     "sig": "TransactionFinalized(bytes32)",
     "topic0": "0x24196ec40f90671b7144e716978686b4f3c7d6b00b23da3971ef2b52af27d87f",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      }
     ]
    },
    {
     "name": "TransactionUndetermined",
     "sig": "TransactionUndetermined(bytes32)",
     "topic0": "0xb9f69df2250e1788b862d0715b1dad98b2a50311c017ebb71f6cd83de656b06d",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      }
     ]
    },
    {
     "name": "UserValueRefunded",
     "sig": "UserValueRefunded(bytes32,address,uint256)",
     "topic0": "0x8cb1768fdc924835d82cc562b1e8743507bc0839dcdef7940f9ba8b357dccd66",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "recipient",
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
     "name": "ValueWithdrawalFailed",
     "sig": "ValueWithdrawalFailed(bytes32,address,uint256)",
     "topic0": "0xd7d0ee861c0ebf42599b922e8f4ad0cafed951841610157bcd56110f49ced8ee",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "recipient",
       "type": "address",
       "indexed": true
      },
      {
       "name": "value",
       "type": "uint256",
       "indexed": false
      }
     ]
    }
   ]
  },
  "clarke": {
   "messages": [
    {
     "name": "AcceptanceMessageUnbacked",
     "sig": "AcceptanceMessageUnbacked(bytes32,uint256)",
     "topic0": "0x9e300d06cf14f346d0093c0920cfb63e577c3de7ec53b407c8ad31384f94d7d4",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "messageIndex",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalGasCeilingBpsSet",
     "sig": "ExternalGasCeilingBpsSet(uint256)",
     "topic0": "0x46b17b8ac4ee73a049b605d2b1d6f321aedc83910cca2e3ef4f308c6a6cca358",
     "inputs": [
      {
       "name": "bps",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalMessageFailedRefundable",
     "sig": "ExternalMessageFailedRefundable(bytes32,bytes32,uint256,uint256,address)",
     "topic0": "0xb515285add948ffd0725d94aaf22817c9da0c499a9358ab7cfd76453cd0ef7a6",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "msgId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "msgIndex",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "value",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "recipient",
       "type": "address",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalOnAcceptanceMessageCancelled",
     "sig": "ExternalOnAcceptanceMessageCancelled(bytes32,uint256)",
     "topic0": "0x33ced687310ca0b4266af10e35128509153e16cb0a26ddc93278933d2753f842",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "messageIndex",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "GenConsensusSet",
     "sig": "GenConsensusSet(address)",
     "topic0": "0xd71cb382901878f93a93cfcb156c01d64cdba2518bf373f5c8281994d4d3d750",
     "inputs": [
      {
       "name": "genConsensus",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "GenManagerSet",
     "sig": "GenManagerSet(address)",
     "topic0": "0x117fe844b219100c9507f8cf3f99af5402ba25dc7c30bdc0cc37dcae23ec24c7",
     "inputs": [
      {
       "name": "genManager",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "Initialized",
     "sig": "Initialized(uint64)",
     "topic0": "0xc7f505b2f371ae2175ee4913f4499e1f2633a7b5936321eed1cdaeb6115181d2",
     "inputs": [
      {
       "name": "version",
       "type": "uint64",
       "indexed": false
      }
     ]
    },
    {
     "name": "InternalMessageEffectCommitted",
     "sig": "InternalMessageEffectCommitted(bytes32,bytes32,bytes32,bytes32)",
     "topic0": "0x62fe32767dfa79584c6a843d9fa0c0e2145738e8d756face8b71bba77be5716b",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "logicalOccurrence",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "generationEffectId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "childTxId",
       "type": "bytes32",
       "indexed": false
      }
     ]
    },
    {
     "name": "MaxAllocatedMessagesSet",
     "sig": "MaxAllocatedMessagesSet(uint256)",
     "topic0": "0x793474085a3b2169e01d60d064f31a4165fd3f26b4985be48ca89f73ccc3ed3c",
     "inputs": [
      {
       "name": "maxAllocatedMessages",
       "type": "uint256",
       "indexed": true
      }
     ]
    },
    {
     "name": "MaxInternalMessageBatchSizeSet",
     "sig": "MaxInternalMessageBatchSizeSet(uint256)",
     "topic0": "0x0bae910a51baa5d145a769fe2df5899585be7172ecbb9165de1c4440daa429de",
     "inputs": [
      {
       "name": "maxInternalMessageBatchSize",
       "type": "uint256",
       "indexed": true
      }
     ]
    },
    {
     "name": "MessageExternalError",
     "sig": "MessageExternalError(bytes32,bytes32,bytes)",
     "topic0": "0x5ae8e754fbc8b7b56c89e264bdcd8bb847036b23ac1a0f791f48b62438f2bab9",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "msgId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "reason",
       "type": "bytes",
       "indexed": false
      }
     ]
    },
    {
     "name": "MessageExternalGasLimitExceeded",
     "sig": "MessageExternalGasLimitExceeded(bytes32,bytes32,uint256,uint256)",
     "topic0": "0xb38c7fe80fa7ac43df0e042b7bb5ce8db00175d644edc94afea5c5298653ec39",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "msgId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "requestedGas",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "executionCapacity",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "MessageExternalOutOfGas",
     "sig": "MessageExternalOutOfGas(bytes32,bytes32,uint256)",
     "topic0": "0x97a034ff8fab7e4de24992575acaa9eb95a9c48411292c420aa711b24405811c",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "msgId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "gasRemaining",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "MessagesOnAcceptance",
     "sig": "MessagesOnAcceptance(bytes32,bytes32)",
     "topic0": "0xd47891a6ff5220ec24aa936c97085771a5c665b9b42f318ee779ff7dba9afedf",
     "inputs": [
      {
       "name": "tx_id",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "msgId",
       "type": "bytes32",
       "indexed": true
      }
     ]
    },
    {
     "name": "MessagesOnFinalization",
     "sig": "MessagesOnFinalization(bytes32,bytes32)",
     "topic0": "0x1a2b93b175bf31d44b127b5c4c0f72cbf128f5230ad594a52a00dfa559c96b51",
     "inputs": [
      {
       "name": "tx_id",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "msgId",
       "type": "bytes32",
       "indexed": true
      }
     ]
    },
    {
     "name": "MinGasPerMessageSet",
     "sig": "MinGasPerMessageSet(uint256)",
     "topic0": "0x7d17c3883cb42fae97c4cf9018f8584b90230610fc305ca7cc3c64e67bf0d86c",
     "inputs": [
      {
       "name": "minGasPerMessage",
       "type": "uint256",
       "indexed": true
      }
     ]
    },
    {
     "name": "MinGasToCatchAndHandleSet",
     "sig": "MinGasToCatchAndHandleSet(uint256)",
     "topic0": "0xa178f61ad9dc567929dd4655ec5b9534714a6b267d0e91a17808c9a8f7e5b3a6",
     "inputs": [
      {
       "name": "minGasToCatchAndHandle",
       "type": "uint256",
       "indexed": true
      }
     ]
    },
    {
     "name": "OwnershipTransferStarted",
     "sig": "OwnershipTransferStarted(address,address)",
     "topic0": "0x38d16b8cac22d99fc7c124b9cd0de2d3fa1faef420bfe791d8c362d765e22700",
     "inputs": [
      {
       "name": "previousOwner",
       "type": "address",
       "indexed": true
      },
      {
       "name": "newOwner",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "OwnershipTransferred",
     "sig": "OwnershipTransferred(address,address)",
     "topic0": "0x8be0079c531659141344cd1fd0a4f28419497f9722a3daafe3b4186f6b6457e0",
     "inputs": [
      {
       "name": "previousOwner",
       "type": "address",
       "indexed": true
      },
      {
       "name": "newOwner",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "UseMinGasPerMessageSet",
     "sig": "UseMinGasPerMessageSet(bool)",
     "topic0": "0xbde62b41f294597ebf7561ba729aa2f6c859938e08c1663ca28c1dac6f42c1bb",
     "inputs": [
      {
       "name": "useMinGasPerMessage",
       "type": "bool",
       "indexed": true
      }
     ]
    }
   ],
   "payments": [
    {
     "name": "CreatedTransaction",
     "sig": "CreatedTransaction(bytes32,uint256)",
     "topic0": "0x8620e7f03a280a3d2aa84bd41ba19524c2d7f1dbfa9d79cb81877b0f8c963f9b",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "txSlot",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalExecRemainderSettled",
     "sig": "ExternalExecRemainderSettled(bytes32,address,uint256)",
     "topic0": "0x322c30f7e1f1c98bb31c4b3e48e826071416d2e4df401892caec44b44ef87050",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "origin",
       "type": "address",
       "indexed": true
      },
      {
       "name": "remainder",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalExecRemainderSettlementFailed",
     "sig": "ExternalExecRemainderSettlementFailed(bytes32,address,uint256)",
     "topic0": "0x373652e5f7b337ceae069b71d4a8c06da4bd2feaa7b125e2ed0baa48b7066cd4",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "origin",
       "type": "address",
       "indexed": true
      },
      {
       "name": "remainder",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalMessageExecutionReimbursed",
     "sig": "ExternalMessageExecutionReimbursed(bytes32,uint256,address,uint256,uint256,uint256,uint256)",
     "topic0": "0xd27779f701a0e7e0aa455b888c4339114c5e3aabe5865451115cf54089554eb3",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "msgIdx",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "executor",
       "type": "address",
       "indexed": true
      },
      {
       "name": "gasUsed",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "lockedGasPrice",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "reimbursement",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "refundToOrigin",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalMessageExecutionReleased",
     "sig": "ExternalMessageExecutionReleased(bytes32,uint256,uint256)",
     "topic0": "0x84333ceca6da7d9ca4f508ca795a9b5b348b64b151ec1bb8285b9ac928114e06",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "msgIdx",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "reservation",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalMessageExecutionReserved",
     "sig": "ExternalMessageExecutionReserved(bytes32,uint256,bytes32,uint256,uint256,uint256)",
     "topic0": "0x91f73961681644914002d73b0db94076080dd6a75cbbf336ef513e7c541816c9",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "msgIdx",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "callKey",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "gasLimit",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "lockedGasPrice",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "reservation",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalMessageExecutionUnfunded",
     "sig": "ExternalMessageExecutionUnfunded(bytes32,uint256,uint256)",
     "topic0": "0x5c35253d8f0a9bd6418a46dab7cc014664e6dd2f1a6bb26b3c7b22e2f7a27729",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "msgIdx",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "required",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalMessageFreezeReleased",
     "sig": "ExternalMessageFreezeReleased(bytes32)",
     "topic0": "0x7de3db6e682337b1717ea39ab5cc28fd06d97d00b5a3ed58844360be92ee14a8",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      }
     ]
    },
    {
     "name": "ExternalMessageRefundOwed",
     "sig": "ExternalMessageRefundOwed(bytes32,address,uint256,bool)",
     "topic0": "0x3d55a785be4b3ac761db916a7d19448d269c5ef3c822c66820df0216d8de4d27",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "recipient",
       "type": "address",
       "indexed": true
      },
      {
       "name": "value",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "toGhost",
       "type": "bool",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalMessageReimbursementFailed",
     "sig": "ExternalMessageReimbursementFailed(bytes32,uint256,address,uint256)",
     "topic0": "0x4e7c3ddf107b1920adf65733c14360fe1b69f17e84e01f747403676ecc60eec7",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "msgIdx",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "executor",
       "type": "address",
       "indexed": true
      },
      {
       "name": "reimbursement",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalMessageValueClaimed",
     "sig": "ExternalMessageValueClaimed(bytes32,address,address,uint256)",
     "topic0": "0xef2163bdf10b9fe0826602c47eadcbb42d26d424da38158371fe5f434ffe746d",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "supplier",
       "type": "address",
       "indexed": true
      },
      {
       "name": "to",
       "type": "address",
       "indexed": true
      },
      {
       "name": "value",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalMessageValueRefunded",
     "sig": "ExternalMessageValueRefunded(bytes32,address,uint256)",
     "topic0": "0x892fb60b7690da1d057c49e27e664acd1eaa85d961b58550bc297c6a0b9d3ad4",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "supplier",
       "type": "address",
       "indexed": true
      },
      {
       "name": "value",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalMessageValueReturnedToGhost",
     "sig": "ExternalMessageValueReturnedToGhost(bytes32,address,uint256)",
     "topic0": "0xd9367240840b05473f809ba22fb94c8f0992a826e7b055ccc2c1be0782a89d0e",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "ghost",
       "type": "address",
       "indexed": true
      },
      {
       "name": "value",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ExternalMessagesFrozen",
     "sig": "ExternalMessagesFrozen(bytes32,uint256,uint256)",
     "topic0": "0x373b20baf6dd7bcbfc04d3a9fd6c3e6f1dcb6aa6f17f4856442b2367efca3552",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "declaredValue",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "availableLimit",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "GhostValueRefunded",
     "sig": "GhostValueRefunded(bytes32,address,address,uint256)",
     "topic0": "0xdcb2cf26feb579fcfdd0dae9518a2dde6e46b480381afd555cef3d4de7c2c0d7",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "ghost",
       "type": "address",
       "indexed": true
      },
      {
       "name": "to",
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
     "name": "Initialized",
     "sig": "Initialized(uint64)",
     "topic0": "0xc7f505b2f371ae2175ee4913f4499e1f2633a7b5936321eed1cdaeb6115181d2",
     "inputs": [
      {
       "name": "version",
       "type": "uint64",
       "indexed": false
      }
     ]
    },
    {
     "name": "InternalChildFeeSetupFailed",
     "sig": "InternalChildFeeSetupFailed(bytes32,bytes32,address,uint256)",
     "topic0": "0xa178d774be5f202ee28d39b9d4bfd26a2c88019acbb3affc0838e5fec9fe7a11",
     "inputs": [
      {
       "name": "parentTxId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "childTxId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "recipient",
       "type": "address",
       "indexed": true
      },
      {
       "name": "messageIndex",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "InternalChildValueRefunded",
     "sig": "InternalChildValueRefunded(bytes32,address,uint256)",
     "topic0": "0xef63445b77e2914a5d7cedba1cd22cc9aa62ec9254965d79c61abd6334fd9edb",
     "inputs": [
      {
       "name": "parentTxId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "ghost",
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
     "name": "InternalMessageCreationFailed",
     "sig": "InternalMessageCreationFailed(bytes32,address,uint256)",
     "topic0": "0x49d1842a33c3ffa3a698587d24e824cde07c30c4c11d34ca967294d919e16dd4",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "recipient",
       "type": "address",
       "indexed": true
      },
      {
       "name": "messageIndex",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "InternalMessageProcessed",
     "sig": "InternalMessageProcessed(bytes32,address,address)",
     "topic0": "0xfcd4925545581224af98ce36b42d51bb88917ea0c3fe675c27e1df1a22282555",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "recipient",
       "type": "address",
       "indexed": true
      },
      {
       "name": "activator",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "NewTransaction",
     "sig": "NewTransaction(bytes32,address,address)",
     "topic0": "0xdab9102861c7483a187584d6371d88316f005af507982ccf95c110879f3ed5a5",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "recipient",
       "type": "address",
       "indexed": true
      },
      {
       "name": "activator",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "OwnershipTransferStarted",
     "sig": "OwnershipTransferStarted(address,address)",
     "topic0": "0x38d16b8cac22d99fc7c124b9cd0de2d3fa1faef420bfe791d8c362d765e22700",
     "inputs": [
      {
       "name": "previousOwner",
       "type": "address",
       "indexed": true
      },
      {
       "name": "newOwner",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "OwnershipTransferred",
     "sig": "OwnershipTransferred(address,address)",
     "topic0": "0x8be0079c531659141344cd1fd0a4f28419497f9722a3daafe3b4186f6b6457e0",
     "inputs": [
      {
       "name": "previousOwner",
       "type": "address",
       "indexed": true
      },
      {
       "name": "newOwner",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "TerminalSettlementArmed",
     "sig": "TerminalSettlementArmed(bytes32,uint8,uint256)",
     "topic0": "0x0301d30802c60b12725abd7ddc9c6dd5298d1f30a645a9918aa45d43cb0b0bb8",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "source",
       "type": "uint8",
       "indexed": true
      },
      {
       "name": "entitlement",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "UnissuedMessagesAtFinalization",
     "sig": "UnissuedMessagesAtFinalization(bytes32,uint256,uint256)",
     "topic0": "0x6565c26927b368d6e75314c8bf1c1e2847f1cdd47b89e10ae002a2889da4d150",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "totalUnissuedValue",
       "type": "uint256",
       "indexed": false
      },
      {
       "name": "unissuedCount",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "ValueWithdrawalFailed",
     "sig": "ValueWithdrawalFailed(bytes32,address,uint256)",
     "topic0": "0xd7d0ee861c0ebf42599b922e8f4ad0cafed951841610157bcd56110f49ced8ee",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "recipient",
       "type": "address",
       "indexed": true
      },
      {
       "name": "value",
       "type": "uint256",
       "indexed": false
      }
     ]
    }
   ],
   "main": [
    {
     "name": "CreatedTransaction",
     "sig": "CreatedTransaction(bytes32,uint256)",
     "topic0": "0x8620e7f03a280a3d2aa84bd41ba19524c2d7f1dbfa9d79cb81877b0f8c963f9b",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "txSlot",
       "type": "uint256",
       "indexed": false
      }
     ]
    },
    {
     "name": "FinalizationEffectsDeferred",
     "sig": "FinalizationEffectsDeferred(bytes32,uint256,address)",
     "topic0": "0x7ae5cef8e39eabf59904ce54b972096c9a1368e25c8ac7f0ccb61ca5d3687357",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "decisionId",
       "type": "uint256",
       "indexed": true
      },
      {
       "name": "recipient",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "InternalMessageProcessed",
     "sig": "InternalMessageProcessed(bytes32,address,address)",
     "topic0": "0xfcd4925545581224af98ce36b42d51bb88917ea0c3fe675c27e1df1a22282555",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "recipient",
       "type": "address",
       "indexed": true
      },
      {
       "name": "activator",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "NewTransaction",
     "sig": "NewTransaction(bytes32,address,address)",
     "topic0": "0xdab9102861c7483a187584d6371d88316f005af507982ccf95c110879f3ed5a5",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "recipient",
       "type": "address",
       "indexed": true
      },
      {
       "name": "activator",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "TransactionAccepted",
     "sig": "TransactionAccepted(bytes32)",
     "topic0": "0xf250caa116f9eac0e4e82d403f131ce0a520b6c232dbcbe270b3729b0aaca09e",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      }
     ]
    },
    {
     "name": "TransactionCancelled",
     "sig": "TransactionCancelled(bytes32,address)",
     "topic0": "0x0a94f6cf3e473cb72e765b24d1365bfcbef8d31a73215bb27e50df39757f578a",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "cancelledBy",
       "type": "address",
       "indexed": true
      }
     ]
    },
    {
     "name": "TransactionFinalized",
     "sig": "TransactionFinalized(bytes32)",
     "topic0": "0x24196ec40f90671b7144e716978686b4f3c7d6b00b23da3971ef2b52af27d87f",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      }
     ]
    },
    {
     "name": "TransactionUndetermined",
     "sig": "TransactionUndetermined(bytes32)",
     "topic0": "0xb9f69df2250e1788b862d0715b1dad98b2a50311c017ebb71f6cd83de656b06d",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      }
     ]
    },
    {
     "name": "UserValueRefunded",
     "sig": "UserValueRefunded(bytes32,address,uint256)",
     "topic0": "0x8cb1768fdc924835d82cc562b1e8743507bc0839dcdef7940f9ba8b357dccd66",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "recipient",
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
     "name": "ValueWithdrawalFailed",
     "sig": "ValueWithdrawalFailed(bytes32,address,uint256)",
     "topic0": "0xd7d0ee861c0ebf42599b922e8f4ad0cafed951841610157bcd56110f49ced8ee",
     "inputs": [
      {
       "name": "txId",
       "type": "bytes32",
       "indexed": true
      },
      {
       "name": "recipient",
       "type": "address",
       "indexed": true
      },
      {
       "name": "value",
       "type": "uint256",
       "indexed": false
      }
     ]
    }
   ]
  }
 }
};
