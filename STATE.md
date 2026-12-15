# Rebuild state

Updated: 16 December 2026 (Asia/Kuala_Lumpur).

## Objective
Rebuild Labs 1–7 for a smart greenhouse monitor, with Lab 7 demonstration due in two days according to the user. Host: Windows Mosquitto. Guest: Ubuntu platform/monitoring. All measured results remain pending until executed.

## Observed
- Existing VM iot_ubuntu_server (UUID 5354decb-1f5a-471f-beae-f0394e922bdd) is powered off and user reports no OS installed.
- Attached Ubuntu server ISO: C:\Users\trq\Downloads\ubuntu-26.04.1-live-server-amd64.iso.
- Disk: 25 GB; 4 vCPU. Raised RAM from 2 GB to 8 GB, disabled 3D, selected DVD then disk boot.
- Adapter 1 already NAT. Configured adapter 2 host-only on VirtualBox Host-Only Ethernet Adapter; Windows address 192.168.56.1.
- Restricted VirtualBox remote-display bind address to 127.0.0.1.
- GitHub CLI works as tariqaq outside the sandbox. Sandbox credential check gave a misleading authentication failure; use elevated execution for authenticated gh operations.
- Source materials and previous context remain local and excluded from public git.

## Next
1. Verify install media and unattended install capability, install Ubuntu and establish SSH.
2. Install Windows Mosquitto and create isolated baseline with real evidence.
3. Deploy platform and security controls, execute positive/negative tests, monitoring and incident drill.
4. Complete sanitized evidence, RTM, Lab 7 answers and repeatable startup documentation.

## Completion gates
No Lab 1–7 completion claimed. See docs/LAB7_REQUIREMENTS.md. Physical sensor availability/integration is unverified; two simulators alone do not satisfy the final project's physical-node requirement.
