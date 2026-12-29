// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title AIOracle (HyperScope On-Chain Prediction Oracle)
 * @notice Kompatibel 100% dengan fungsi minimal AIOracle:
 *         aiOperator(), latestPrediction(), statusKeputusan(), updatePrediksiAI(uint256,string).
 *         Dilengkapi event PrediksiDiperbarui agar gas receipt & feed konsensus terbaca real-time.
 */
contract AIOracle {
    address public aiOperator;
    uint256 public latestPrediction;
    string public statusKeputusan;

    event PrediksiDiperbarui(
        uint256 indexed skor,
        string status,
        address indexed operator,
        uint256 timestamp
    );

    constructor() {
        aiOperator = msg.sender; // Hanya wallet AI kamu yang boleh update hasil
    }

    function updatePrediksiAI(uint256 _skor, string memory _status) public {
        require(msg.sender == aiOperator, "Bukan wallet AI resmi!");
        require(_skor <= 100, "Skor maksimal 100");
        latestPrediction = _skor;
        statusKeputusan = _status;
        emit PrediksiDiperbarui(_skor, _status, msg.sender, block.timestamp);
    }
}
